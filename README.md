# Crew Event

An Expo mobile app for event organizers and crew, backed by Supabase. The interface is English; authentication, event listings, applications, attendance, and payment status are protected with Supabase Row Level Security.

## Features

- Email/password sign-up and sign-in; new accounts default to the least-privilege `crew` role.
- Admin workspace to publish events, review/approve/reject applications, and mark payouts paid or unpaid.
- Crew workspace to browse open events, apply once per event, check in/out after approval, and view application/payment status.
- Supabase SQL migration with role safeguards, RLS policies, and attendance RPCs.
- Session persistence using AsyncStorage. The app uses only the public publishable/anon key; never put a `service_role` key in the mobile app.

## 1. Configure Supabase

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/migrations/20261206000000_initial_schema.sql`](supabase/migrations/20261206000000_initial_schema.sql). Alternatively, install the Supabase CLI and run `supabase db push` after linking this project.
3. In **Project Settings → API** (or the project Connect dialog), copy the Project URL and the **publishable key** (legacy projects may show an `anon` key).
4. Copy `.env.example` to `.env` and replace the placeholders:

   ```env
   EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_ANON_KEY
   ```

   The variable keeps the `ANON_KEY` name for compatibility; a Supabase publishable key is accepted here. Expo embeds `EXPO_PUBLIC_` values into the client bundle, so these must be public keys. Do not use a secret or service-role key.
5. In **Authentication → URL Configuration**, set suitable site/redirect URLs if you customize email confirmation flows. For local testing, sign-up may require email confirmation depending on your Supabase Auth settings.

## 2. Bootstrap the first admin

All public sign-ups become crew. After creating your account and confirming the email if required, run this once in the SQL Editor, replacing the email:

```sql
update public.profiles p
set role = 'admin'
from auth.users u
where p.id = u.id and lower(u.email) = lower('admin@example.com');
```

This is an administrative SQL operation, not an app feature. Only trusted project admins should run it. Do not allow users to choose their own role during sign-up.

## 3. Run Expo

```bash
npm install
npx expo start
```

Scan the QR code with Expo Go, or press `a` for Android, `i` for iOS (macOS), or `w` for web. If your environment has no Expo CLI, `npm run start` is equivalent. Restart Expo after editing `.env` so the public config is reloaded.

## Data and access rules

- Authenticated users can read event listings. Only admins can create, edit, or delete events.
- Crew can create one pending application for an open event and read only their own applications. Admins can read and review all applications.
- Crew cannot change application status or payment status. Admin-only RLS controls review and payout updates.
- Attendance uses `check_in(application_id)` and `check_out(application_id)` RPCs. The database verifies the caller owns an approved application and enforces the valid attendance sequence.
- Profiles are private to the account and admins. A database trigger prevents crew from changing their own role.

**Payment status only records whether an organizer marked a payout paid.** This app does not collect card details or initiate money transfers; connect a trusted payment provider separately if actual disbursement is required.

## Notes

The repository previously contained only a minimal README, so this implementation establishes the Expo project and Supabase schema from scratch. Supabase URL/key values were not present in the repository or conversation message; add them locally to `.env` using the setup above. `.env` is intentionally not committed.
