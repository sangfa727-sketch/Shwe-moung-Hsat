# Legacy Supabase setup — retired

> **Do not follow this guide.** Shwe Mong Hsat's approved backend is Neon.
> Supabase is not an alternative, fallback, or supported deployment target.

The old Supabase adapter and its setup instructions are retained temporarily
only because existing source modules and historical tests have not yet been
fully removed. Runtime activation is hard-disabled: even if
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are present,
the application will not create a connected Supabase data session.

Current Neon integration is limited to authentication, profile bootstrap,
and Shop Owner/Rider role requests. Shop, menu, cart, order, rider operations,
and other business records are **not yet persisted to Neon**; the current
business-state store remains device-local. Do not treat demo/local records
as shared, authoritative, or production-ready.

Do not add Supabase credentials to source files, GitHub Actions secrets,
GitHub Pages build variables, or deployment environments. The remaining
legacy Supabase modules/dependency will be retired only after their imports,
tests, and existing workflows can be removed without data loss or regression.
