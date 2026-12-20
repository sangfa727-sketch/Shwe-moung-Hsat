-- Role-specific self-registration requests. Only shop_owner/rider may be requested;
-- the authenticated API grants customer by default and admins grant elevated roles.
CREATE TABLE IF NOT EXISTS public.role_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  requested_role text NOT NULL CHECK (requested_role IN ('shop_owner','rider')),
  applicant_name text NOT NULL CHECK (length(btrim(applicant_name)) BETWEEN 1 AND 120),
  phone text NOT NULL CHECK (length(btrim(phone)) BETWEEN 5 AND 32),
  shop_name text,
  vehicle_note text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  review_note text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  CHECK (
    (requested_role = 'shop_owner' AND shop_name IS NOT NULL AND length(btrim(shop_name)) BETWEEN 1 AND 160)
    OR (requested_role = 'rider' AND shop_name IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS role_requests_one_pending_per_user
  ON public.role_requests(user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS role_requests_review_queue
  ON public.role_requests(status, requested_at) WHERE status = 'pending';
INSERT INTO public.schema_migrations(version, name)
VALUES (2, 'role_registration_requests')
ON CONFLICT (version) DO NOTHING;