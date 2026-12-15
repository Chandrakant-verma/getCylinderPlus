# Local account and Maps setup

Run the account commands from the `backend` folder in a second PowerShell terminal. If your terminal is at the repository root, run `Set-Location backend` first. The backend reads `backend/.env`. Vite reads `frontend/.env`. Use [.env.example for the backend](../backend/.env.example) and [.env.example for the frontend](../frontend/.env.example) as references. A file named `.env.real` is a backup unless your startup command explicitly loads it.

## Sign in with the account for each portal

| Account | Local URL |
| --- | --- |
| Customer | [Customer sign-in](http://localhost:5173/users/login) |
| Delivery captain | [Captain sign-in](http://localhost:5173/captains/login) |
| Admin | [Admin sign-in](http://localhost:5173/admins/login) |

Each role has its own account record. Use the email registered or provisioned for that role. A captain onboarding code is only used during registration.

### Recover an existing admin

Use the admin email from the same MongoDB database configured in `backend/.env`. The command updates the password hash in place and invalidates previous admin sign-in tokens. It also works for a legacy admin record without a usable hash.

```powershell
$env:ADMIN_EMAIL = Read-Host 'Existing admin email'
$env:ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'New admin password (at least 12 characters)' -AsSecureString)).Password
try {
    npm.cmd run admin:provision -- --reset-password
} finally {
    Remove-Item Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
```

For a new admin, provide `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_FIRST_NAME`, `ADMIN_LAST_NAME`, `ADMIN_ADDRESS`, and `ADMIN_CONTACT_NUMBER` in the terminal session, then run `npm.cmd run admin:provision`. Operator passwords require at least 12 characters and at most 72 bytes.

### Recover an existing captain

Give the command the email of the existing captain. It updates their password in place, preserves their branch and delivery history, and invalidates older HTTP sessions and reconnects. Restart the backend afterward to disconnect any active tracking sockets.

```powershell
$env:CAPTAIN_EMAIL = Read-Host 'Existing captain email'
$env:CAPTAIN_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'New captain password (at least 12 characters)' -AsSecureString)).Password
try {
    npm.cmd run captain:reset-password
} finally {
    Remove-Item Env:CAPTAIN_EMAIL, Env:CAPTAIN_PASSWORD -ErrorAction SilentlyContinue
}
```

For a new captain, an admin first adds a delivery branch under **Branches & pricing**. The captain registers at [Captain registration](http://localhost:5173/captains/signup) and selects that branch. If configured, give the captain the value of `CAPTAIN_SIGNUP_CODE` privately. You choose that code and store it in `backend/.env`. Production signup requires a code. Local development accepts signup without one.

## Fix Use current location

1. Open the registration page via `http://localhost:5173` on your computer or an HTTPS URL. Allow location access in the browser. A plain HTTP LAN address opened on another device may block geolocation. [Browser geolocation requirements](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition)
2. In Google Cloud, select the project that owns your key. Link an active billing account, enable **Geocoding API**, and confirm the server key can use that API. Keep `GOOGLE_MAPS_API` in `backend/.env`. Use server-side IP restrictions where your backend has a stable egress address. [Geocoding setup and API key restrictions](https://developers.google.com/maps/documentation/geocoding/guides-v3/get-api-key)
3. Restart the backend and try **Use current location** again. You can type the address if your browser cannot supply coordinates. Customer registration also uses Distance Matrix to assign a branch. If you are configuring a new Google Cloud project, check its API availability. Google has restricted legacy Distance Matrix to existing enabled projects. Captain registration uses the branch you select. [Google Distance Matrix API availability](https://developers.google.com/maps/documentation/distance-matrix/)

To test the backend address lookup independently of browser permission, send a request with a public test coordinate.

```powershell
Invoke-RestMethod 'http://localhost:3000/maps/get-address-from-coordinate?lat=21.25&lng=81.62'
```

This sends a request to your configured Google Maps project. A working lookup returns an address string.

## Where the environment values come from

| Setting | Where to get the value |
| --- | --- |
| `DB_CONNECT` | Use the existing working URI. For local MongoDB, use `mongodb://127.0.0.1:27017/getcylinder`. For Atlas, use the cluster's application connection string with its database user. [Atlas connection instructions](https://www.mongodb.com/docs/atlas/driver-connection/) |
| `JWT_SECRET`, `CAPTAIN_SIGNUP_CODE` | Generate separate values with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep your current working JWT secret to preserve existing sign-ins. Share the onboarding code only with authorized captains. |
| `GOOGLE_MAPS_API` | Use the server API key from the Google Cloud project with active billing and the required APIs. [Google Geocoding setup](https://developers.google.com/maps/documentation/geocoding/guides-v3/get-api-key) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Generate a pair in the Razorpay Dashboard in **Test Mode** for local checkout testing. [Razorpay API keys](https://razorpay.com/docs/payments/dashboard/account-settings/api-keys) |
| `RAZORPAY_WEBHOOK_SECRET` | Choose a separate signing secret when configuring a Razorpay webhook and use the same value in `backend/.env`. This is needed for webhook delivery and interrupted-checkout recovery. [Razorpay webhook setup](https://razorpay.com/docs/webhooks/setup-edit-payments/) |
| `GEMINI_API_KEY` | Create a key in Google AI Studio for the customer assistant and admin Intelligence. It can be left blank for sign-in. [Gemini API keys](https://ai.google.dev/gemini-api/docs/api-key) |
| `VITE_API_URL`, `CLIENT_URL` | No credentials are needed. For default local ports, use `VITE_API_URL=http://localhost:3000` and `CLIENT_URL=http://localhost:5173,http://localhost:4173`. |
| `AI_EVAL_MONGO_URI`, `VITE_SUPPORT_EMAIL`, `VITE_SUPPORT_PHONE` | Optional. The first is for isolated live evaluation. The other two are public contact details displayed on the site. |
