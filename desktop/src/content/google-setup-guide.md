# Connect Google Workspace

Follow these steps to create your own Google Cloud OAuth client. You will finish with a Client ID and Client Secret that you can paste into Crux.

## Step 1. Create a Google Cloud project

Open [New Project](https://console.cloud.google.com/projectcreate).

- Project name: use any clear name, such as `crux-personal`.
- Project ID: keep the generated value unless you want to customize it.
- Parent resource: leave it as `No organization` for a personal Google account.

Click Create, then make sure the new project is selected in the Google Cloud header before continuing.

## Step 2. Enable the Google Workspace APIs

Open each API in the same project and click Enable. If an API already says Enabled, move to the next one.

1. [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com)
2. [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)
3. [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
4. [Google Docs API](https://console.cloud.google.com/apis/library/docs.googleapis.com)
5. [Google Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com)
6. [Google Slides API](https://console.cloud.google.com/apis/library/slides.googleapis.com)

## Step 3. Configure the OAuth consent screen

Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). If it says Google Auth Platform is not configured yet, click Get started.

Complete the setup:

1. App Information: enter any app name, such as `Crux Workspace`, choose your email as the user support email, then click Next.
2. Audience: choose External, then click Next. This keeps the app available to personal Google accounts while it is in testing.
3. Contact Information: enter your email address, then click Next.
4. Finish: accept the Google API Services User Data Policy, click Continue, then click Create.

Keep the publishing status in Testing. You do not need to publish the app for your own account.

## Step 4. Add data access scopes

Open [Data Access](https://console.cloud.google.com/auth/scopes), then click Add or remove scopes.

In the side panel, scroll to Manually add scopes. Paste the scopes below, click Add to table, then click Update.

```
https://www.googleapis.com/auth/gmail.modify
https://www.googleapis.com/auth/gmail.settings.basic
https://www.googleapis.com/auth/drive
https://www.googleapis.com/auth/calendar
https://www.googleapis.com/auth/documents
https://www.googleapis.com/auth/spreadsheets
https://www.googleapis.com/auth/presentations
```

Back on the Data Access page, click Save. The Gmail scopes may appear under restricted scopes; that is expected.

## Step 5. Add yourself as a test user

Open [Audience](https://console.cloud.google.com/auth/audience).

Under Test users, click Add users. Enter the same Google email address you will use to connect Crux, then click Save.

Only test users can sign in while the app is in Testing, so this step is required.

## Step 6. Create an OAuth client

Open [Clients](https://console.cloud.google.com/auth/clients), then click Create client.

- Application type: choose Desktop app.
- Name: use any clear name, such as `Crux Desktop`.

Click Create.

## Step 7. Copy the OAuth credentials into Crux

When Google shows the OAuth client created dialog, copy both values:

- Client ID
- Client secret

Return to Crux, paste them into the Connect Google Workspace dialog, and click Connect.

## Done

Sign in with the same test user email, allow the requested Google Workspace permissions, and the connector will finish linking.
