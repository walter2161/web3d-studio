DROP POLICY IF EXISTS "anyone can submit" ON public.registration_requests;

CREATE POLICY "anyone can submit a pending request"
ON public.registration_requests
FOR INSERT
TO anon, authenticated
WITH CHECK (
  status = 'pending'
  AND char_length(email) BETWEEN 5 AND 254
  AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  AND (name IS NULL OR char_length(name) <= 120)
  AND (reason IS NULL OR char_length(reason) <= 2000)
);