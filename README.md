# DILORA LIVE

**Create • Connect • Grow • Earn**

DILORA LIVE is a creator-first social platform built around one account for every member. Every registered member can create content and access Creator Studio; there is no separate creator identity or creator approval step.

## Main pages

- `index.html` — public landing page
- `member.html` — shared member sign-in and account creation
- `member-home.html` — social app and Creator Studio
- `creator.html` — Creator Studio information page that routes to the shared member sign-in
- `admin.html` — restricted platform administration
- `assets/` — frontend scripts, styles and brand assets
- `sw.js`, `manifest.webmanifest` — PWA shell and install metadata

## Implemented platform areas

- Member accounts, profiles, posts, photos/videos, stories, Reels, follows and discovery
- Direct messaging, notifications and notification preferences
- Friends, saved posts, block and mute controls, reports and moderation
- Creator Studio analytics, video editing tools, Creator Academy, missions and achievements
- Creator collaborations, challenges, match preferences and priority support routing
- Communities, fan clubs, broadcast spaces and events
- Business profiles, contact-based marketplace listings, brand profiles and campaign applications
- LiveKit live streaming, guest invitations, polls, audience Q&A, reactions and virtual gifts
- Admin user management, account status history, moderation, marketplace review and monetization overview
- PWA install prompt, public static offline shell and offline fallback

## Launch limitations — read before public release

- Virtual coins, gifts and recognition points are not cash, rupees or withdrawable balances.
- Real-money creator revenue, paid memberships, checkout, payment gateway, tax/KYC processing and withdrawals are not enabled.
- Facebook-style advertising inventory, ad measurement, revenue allocation and creator payouts are not yet integrated. Do not represent estimated or test earnings as payable money.
- Marketplace listings are contact-based; in-app checkout is not implemented.
- Creator matchmaking is rule-based, not AI-powered.
- Live highlight markers save timestamps and labels; they do not generate replay clips.
- Video remix currently creates a text-based remix reference, not a full video duet.
- Mobile OTP/SMS sign-in is not enabled until an SMS provider is configured.
- Android debug APK packaging is configured in GitHub Actions. A successful debug build is for testing only; production release signing, Play Store preparation and real-device acceptance testing remain separate tasks.
- Browser, mobile-device, multi-account, LiveKit end-to-end and production load testing remain required before a public production launch.
- Supabase Auth leaked-password protection is currently disabled. Enable it in the Supabase Dashboard under Authentication → Password Security.
- The database has applied Supabase migrations, but the SQL migration source files still need to be versioned in this repository to make database setup fully reproducible.

## Android build

The GitHub Actions workflow **Build DILORA LIVE Android APK** checks JavaScript syntax, prepares the web app, generates/synchronizes the Capacitor Android project, builds a debug APK and uploads it as a workflow artifact. Download the artifact from the successful workflow run's **Artifacts** section.

For local web preparation, run `npm run prepare:web`. Native Android generation and signing are separate steps.

## Security

Use only the Supabase publishable key in browser code. Keep service-role keys, LiveKit API secrets and other server credentials in Supabase Edge Function secrets. Row-level security and server-side LiveKit authorization checks are enforced in the backend; complete the documented security and device test matrix before production release.

Some database security-linter warnings concern authenticated execution of the follow-request SECURITY DEFINER RPCs. Those functions contain authorization checks and are used by the follow-request flow; do not revoke their execution grants without first replacing that feature with a safe alternative. Review their grants and tests as part of the production security review.
