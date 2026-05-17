# Connect Google Workspace

Follow these steps to get your Client ID and Client Secret.

## Step 1. Create a project

Open [Google Cloud Console](https://console.cloud.google.com/projectcreate).

- Project name: anything (e.g. `crux-personal`)
- Location: leave as `No organization`

Click Create.

![step-1-create-project](placeholder)

## Step 2. Enable APIs

Open each link and click Enable in the same project:

1. [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com)
2. [Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)
3. [Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
4. [Docs API](https://console.cloud.google.com/apis/library/docs.googleapis.com)
5. [Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com)
6. [Slides API](https://console.cloud.google.com/apis/library/slides.googleapis.com)

![step-2-enable-apis](placeholder)

## Step 3. OAuth consent screen

Open [OAuth consent screen](https://console.cloud.google.com/auth/overview).

- User Type: External
- App name: anything
- User support email: your email
- Developer contact: your email

Save and continue.

![step-3-consent-screen](placeholder)

## Step 4. Add scopes

Open [Data Access](https://console.cloud.google.com/auth/scopes). Click Add or remove scopes. Paste each scope and click Add:

```
https://www.googleapis.com/auth/gmail.modify
https://www.googleapis.com/auth/gmail.settings.basic
https://www.googleapis.com/auth/drive
https://www.googleapis.com/auth/calendar
https://www.googleapis.com/auth/documents
https://www.googleapis.com/auth/spreadsheets
https://www.googleapis.com/auth/presentations
```

Save.

![step-4-scopes](placeholder)

## Step 5. Add a test user

Open [Audience](https://console.cloud.google.com/auth/audience). Click Add users. Enter your Gmail address. Save.

![step-5-test-user](placeholder)

## Step 6. Create OAuth Client

Open [Credentials](https://console.cloud.google.com/apis/credentials). Click Create Credentials, then OAuth Client ID.

- Application type: **Desktop app**
- Name: anything

Click Create.

![step-6-oauth-client](placeholder)

## Step 7. Copy keys

Copy the Client ID and Client Secret from the popup. Paste them in the Crux Connect dialog.

![step-7-copy-keys](placeholder)

## Done

Click Connect. Sign in with your Google account. Grant the scopes. You're in.
