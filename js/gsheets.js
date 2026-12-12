/* ============================================
   Google Sheets API Integration
   Uses Google Identity Services (GIS) for OAuth2
   and direct REST API calls for Sheet operations
   ============================================ */

let accessToken = null;
let tokenClient = null;
let sheetId = null;
let sheetName = null; // Auto-detected (e.g. "Sheet1", "Trang tính1")
let sheetGridId = 0; // Auto-detected numeric sheetId for batchUpdate
let tokenExpiresAt = 0;

/**
 * Extract Sheet ID from a Google Sheets URL
 * Supports various URL formats
 */
export function extractSheetId(url) {
    if (!url) return null;
    const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
}

/**
 * Get the current Sheet ID
 */
export function getSheetId() {
    return sheetId;
}

/**
 * Set the Sheet ID (extracted from URL)
 */
export function setSheetId(id) {
    if (sheetId !== id) {
        sheetName = null;
        sheetGridId = 0;
    }
    sheetId = id;
}

/**
 * Initialize the Google OAuth2 token client
 * @param {string} clientId - OAuth2 Client ID from Google Cloud Console
 * @param {function} callback - Called with (token, error)
 */
export function initTokenClient(clientId, callback) {
    if (!window.google?.accounts?.oauth2) {
        console.error('Google Identity Services library not loaded yet');
        callback(null, 'Google Identity Services chưa được tải. Hãy đợi một chút và thử lại.');
        return false;
    }

    try {
        tokenClient = google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: 'https://www.googleapis.com/auth/spreadsheets',
            callback: (response) => {
                if (response.error) {
                    console.error('OAuth error:', response);
                    callback(null, response.error_description || response.error);
                    return;
                }
                accessToken = response.access_token;
                // Token expires in ~1 hour, store expiry time
                tokenExpiresAt = Date.now() + (response.expires_in || 3600) * 1000;

                // Save token info to localStorage
                localStorage.setItem('gsheets_token', accessToken);
                localStorage.setItem('gsheets_token_expires', tokenExpiresAt.toString());

                callback(accessToken, null);
            },
        });
        return true;
    } catch (err) {
        console.error('Failed to init token client:', err);
        callback(null, err.message);
        return false;
    }
}

/**
 * Trigger Google Sign-in popup
 */
export function requestSignIn() {
    if (!tokenClient) {
        throw new Error('Token client not initialized. Call initTokenClient first.');
    }
    tokenClient.requestAccessToken();
}

/**
 * Check if we have a valid access token
 */
export function isAuthenticated() {
    if (!accessToken) return false;
    if (Date.now() >= tokenExpiresAt) {
        accessToken = null;
        return false;
    }
    return true;
}

/**
 * Manually set an access token (e.g., restored from localStorage)
 */
export function setAccessToken(token, expiresAt) {
    accessToken = token;
    if (expiresAt) tokenExpiresAt = expiresAt;
}

/**
 * Get the current access token
 */
export function getAccessToken() {
    return accessToken;
}

/**
 * Clear authentication state
 */
export function clearAuth() {
    accessToken = null;
    tokenExpiresAt = 0;
    localStorage.removeItem('gsheets_token');
    localStorage.removeItem('gsheets_token_expires');
}

/**
 * Re-authenticate if token expired
 */
export async function ensureAuthenticated() {
    if (isAuthenticated()) return true;

    // Try to re-request token silently
    return new Promise((resolve) => {
        if (!tokenClient) {
            resolve(false);
            return;
        }
        try {
            // This will show a consent popup if needed
            tokenClient.requestAccessToken({ prompt: '' });
            // We can't directly know when this completes,
            // the callback in initTokenClient will fire
            // For now, we rely on the caller to handle this flow
            resolve(false);
        } catch {
            resolve(false);
        }
    });
}

/**
 * Make an authenticated API request
 */
async function apiRequest(url, options = {}) {
    if (!accessToken) {
        throw new Error('NOT_AUTHENTICATED');
    }

    const headers = {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...options.headers,
    };

    const response = await fetch(url, { ...options, headers });

    if (response.status === 401) {
        // Token expired
        accessToken = null;
        throw new Error('TOKEN_EXPIRED');
    }

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const message = errorData.error?.message || `HTTP ${response.status}`;
        throw new Error(message);
    }

    return response.json();
}

/**
 * Convert 1-based column count to A1 column letters (e.g. 4 -> "D")
 */
function getColumnLetter(columnNumber) {
    let col = '';
    let num = columnNumber;
    while (num > 0) {
        const rem = (num - 1) % 26;
        col = String.fromCharCode(65 + rem) + col;
        num = Math.floor((num - 1) / 26);
    }
    return col || 'A';
}

/**
 * Format and URL-encode an A1 range with proper single-quote escaping
 */
function formatSheetRange(rangeSuffix = '') {
    const rawName = (sheetName || 'Sheet1').replace(/'/g, "''");
    const quotedName = `'${rawName}'`;
    const full = rangeSuffix ? `${quotedName}!${rangeSuffix}` : quotedName;
    return encodeURIComponent(full);
}

/**
 * Ensure first sheet's title and numeric sheetId are loaded
 */
async function ensureSheetMetadata() {
    if (sheetName) return;
    try {
        const data = await apiRequest(
            `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=properties.title,sheets.properties(sheetId,title)`
        );
        if (data.sheets && data.sheets.length > 0) {
            sheetName = data.sheets[0].properties.title;
            sheetGridId = data.sheets[0].properties.sheetId ?? 0;
        }
    } catch (err) {
        // Let caller's API request surface auth/network errors if needed
        if (err.message === 'NOT_AUTHENTICATED' || err.message === 'TOKEN_EXPIRED') {
            throw err;
        }
        console.warn('Could not auto-detect sheet metadata:', err);
    }
}

/**
 * Test connection and auto-detect sheet tab name
 */
export async function testConnection() {
    try {
        const data = await apiRequest(
            `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=properties.title,sheets.properties(sheetId,title)`
        );
        // Auto-detect the first sheet's name and numeric ID
        if (data.sheets && data.sheets.length > 0) {
            sheetName = data.sheets[0].properties.title;
            sheetGridId = data.sheets[0].properties.sheetId ?? 0;
            console.log('Detected sheet name:', sheetName);
        }
        return { success: true, title: data.properties?.title };
    } catch (err) {
        return { success: false, error: err.message };
    }
}

/**
 * Get the detected sheet tab name (fallback to "Sheet1")
 */
export function getSheetName() {
    return sheetName || 'Sheet1';
}

/**
 * Set sheet name manually
 */
export function setSheetName(name) {
    sheetName = name;
}

/**
 * Fetch all rows from the first sheet
 * @returns {Array<Array<string>>} 2D array of cell values
 */
export async function fetchAllRows() {
    await ensureSheetMetadata();
    const range = formatSheetRange();
    const data = await apiRequest(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}`
    );
    return data.values || [];
}

/**
 * Append a new row to the first sheet
 * @param {Array<string>} rowData - Array of cell values
 */
export async function appendRow(rowData) {
    await ensureSheetMetadata();
    const range = formatSheetRange();
    return apiRequest(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        {
            method: 'POST',
            body: JSON.stringify({
                values: [rowData],
            }),
        }
    );
}

/**
 * Update an entire row by 0-based index
 * @param {number} rowIndex - 0-based row index
 * @param {Array<string>} rowData - Array of cell values
 */
export async function updateRow(rowIndex, rowData) {
    await ensureSheetMetadata();
    const rowNumber = rowIndex + 1;
    const endCol = getColumnLetter(rowData.length);
    const range = formatSheetRange(`A${rowNumber}:${endCol}${rowNumber}`);
    return apiRequest(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?valueInputOption=RAW`,
        {
            method: 'PUT',
            body: JSON.stringify({
                values: [rowData],
            }),
        }
    );
}

/**
 * Update a specific cell range
 * @param {string} range - Cell range (e.g., "C1" or "Sheet1!A1")
 * @param {string} value - New value
 */
export async function updateCell(range, value) {
    await ensureSheetMetadata();
    const fullRange = range.includes('!')
        ? encodeURIComponent(range)
        : formatSheetRange(range);
    return apiRequest(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${fullRange}?valueInputOption=RAW`,
        {
            method: 'PUT',
            body: JSON.stringify({
                values: [[value]],
            }),
        }
    );
}

/**
 * Delete a specific row by index (0-based)
 * @param {number} rowIndex - 0-based row index to delete
 */
export async function deleteRow(rowIndex) {
    await ensureSheetMetadata();
    return apiRequest(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}:batchUpdate`,
        {
            method: 'POST',
            body: JSON.stringify({
                requests: [
                    {
                        deleteDimension: {
                            range: {
                                sheetId: sheetGridId,
                                dimension: 'ROWS',
                                startIndex: rowIndex,
                                endIndex: rowIndex + 1,
                            },
                        },
                    },
                ],
            }),
        }
    );
}

/**
 * Get the number of rows in the sheet
 */
export async function getRowCount() {
    const rows = await fetchAllRows();
    return rows.length;
}
