// OAuth client IDs for the cloud services. Not secrets: they only name the app on the
// service's sign-in page. Leave a value empty and that service shows "not set up".
//
// Google Drive: Google Cloud Console → APIs & Services → enable "Google Drive API" →
// Credentials → OAuth client ID → type "Web application" → Authorized redirect URI:
//   https://<extension-id>.chromiumapp.org/
// (the exact value is shown on SecureVault's Sync page). Scope used: drive.appdata only.

export const GOOGLE_CLIENT_ID = '';

export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/drive.appdata'];
