# App Owner UI/UX Design Baseline

Status: user-approved visual/interaction baseline
Reference source commit: \`7816c2bf3dd56a650b9576f043360cd52e9c81c6\`
Reference surface: Neon-backed App Owner Console, especially \`components/NeonAdmin.tsx\`
Scope: preserve the currently accepted App Owner experience when making future UI/UX changes.

## Non-regression rule

This baseline is the minimum accepted quality bar, not a suggestion or an optional legacy design. Future work (including Muse AI-assisted design work) may improve it, but must not silently restore an older UI, remove an existing interaction, or replace the accepted experience with a lower-quality implementation.

Before changing an established screen:
1. Read this baseline and inspect the current implementation at the reference commit.
2. Identify the exact user-visible improvement and the affected states.
3. Preserve all existing working features unless the user explicitly approves their removal.
4. Compare before/after on phone-sized viewports; also check tablet layout where applicable.
5. Run CI and targeted regression tests. Do not call the change complete based on a green CI result alone.
6. If the proposed design is materially different, show the proposed change and obtain user approval before replacing the baseline.

## Category editor: required behavior

- Present friendly, user-facing labels and choices. Never expose internal identifiers such as \`icon key\`, \`color key\`, enum keys, storage keys, or implementation metadata as ordinary form fields.
- Keep category icon and color selection as visual, understandable choices.
- Keep category image upload available (JPG, PNG, WebP, with the existing size validation).
- Keep the image preview inside the actual circular crop viewport.
- Support direct touch manipulation: one-finger drag/pan and two-finger pinch zoom. Do not require a separate zoom slider or external zoom buttons.
- Permit zooming out enough to fit the complete source image when appropriate; do not force an unnecessarily tight centre crop.
- Preserve aspect-ratio-aware movement bounds so users cannot pan the image into blank edges.
- Keep save/upload processing guards, validation, and the existing category image persistence flow.
- Keep the selected crop framing consistent between preview and the saved image.
- Keep clear/remove image behavior and fallback to the selected category icon.

## Visual and interaction quality

- Preserve the accepted premium visual language, spacing, touch target sizing, responsive behavior, and low-end-phone performance optimizations.
- Keep loading, disabled, error, empty, and success states understandable and visually consistent.
- Respect reduced-motion preferences and avoid expensive blur/shadow animations on frequently rendered controls.
- Do not trade away accessibility, keyboard behavior, or responsive layout for visual effects.

## Explicitly prohibited regressions

- Reintroducing technical \`icon key\` / \`color key\` fields into normal user workflows.
- Restoring the older crop workflow that depends on a separate zoom slider/buttons.
- Removing upload, preview, crop positioning, save guards, or image persistence.
- Reverting to an older implementation merely because it exists in Git history.
- Replacing the accepted Neon App Owner screen with the legacy Admin screen without an audited migration plan and explicit approval.

## Architecture and release boundary

The reference UI currently belongs to the Neon-backed App Owner implementation on the development line. The repository \`main\` branch has a different legacy application path and does not contain \`components/NeonAdmin.tsx\` at this reference point. Therefore:
- Do not copy UI files into \`main\` in isolation or assume this document makes the Neon feature production-ready.
- First reconcile the application entry point, authentication, API/backend contract, dependencies, migrations, storage, and deployment strategy.
- Keep Development and Production isolated. No Production deployment, database migration/write, storage mutation, or PR merge is authorized by this design document.
- Production promotion requires exact-SHA CI, architecture/security review, migration preflight, end-to-end verification, and the user's explicit approval for each gated operation.

## Regression checklist

- [ ] No technical icon/color keys are visible in the user-facing category editor.
- [ ] Category image upload and validation work.
- [ ] One-finger pan works in all supported directions.
- [ ] Two-finger pinch zoom works.
- [ ] Zoom-out can fit the complete image where the aspect ratio permits.
- [ ] Crop bounds prevent blank edges.
- [ ] Preview framing matches the saved image.
- [ ] Save, logout/login, and image persistence remain correct.
- [ ] Existing categories without photos still render their icon/color fallback.
- [ ] Phone layout and touch targets remain usable.
- [ ] Tablet layout remains responsive.
- [ ] Loading/error/reduced-motion states remain correct.
- [ ] Exact-SHA CI and targeted tests pass; phone E2E is separately confirmed.
