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

## Important launch limitations

- Virtual coins, gifts and recognition points are not cash, rupees or withdrawable balances.
- Real-money creator revenue, paid memberships, checkout, payment gateway, tax/KYC processing and withdrawals are not enabled.
- Marketplace listings are contact-based; in-app checkout is not implemented.
- Creator matchmaking is rule-based, not AI-powered.
- Live highlight markers save timestamps and labels; they do not generate replay clips.
- Video remix currently creates a text-based remix reference, not a full video duet.
- Mobile OTP/SMS sign-in is not enabled until an SMS provider is configured.
- PWA installability is prepared, but a native Android APK has not been built or signed in this repository.
- Browser, mobile-device, multi-account, LiveKit end-to-end and production load testing remain required before a public production launch.
- Supabase Auth leaked-password protection still needs to be enabled in the Supabase Dashboard under Authentication → Password Security.

## Android preparation

The repository includes Capacitor configuration and a web preparation script. Run `npm run prepare:web` to assemble the web app into `www/`. Native Android generation and signing are separate build steps and are not represented as completed.

## Security

Use only the Supabase publishable key in browser code. Keep service-role keys, LiveKit API secrets and other server credentials in Supabase Edge Function secrets. Account suspension, row-level security and server-side LiveKit authorization checks are enforced in the backend; perform the full test matrix before production release.
