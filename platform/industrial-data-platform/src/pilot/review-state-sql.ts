/** One current-review rule for review inspection and product release.
 * A superseded, expired or revoked latest review never revives an older approval. */
export function actionReviewStateSql(s: string): string {
  if (s !== "scale_runtime") throw new Error("Unexpected review schema.")
  return `
CREATE OR REPLACE FUNCTION ${s}.current_action_reviews_v1(tenant_value text,action_value text,at_value timestamptz)
RETURNS TABLE(kind text,decision text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $current_reviews$
DECLARE owner_name text; effective_at timestamptz;
BEGIN
  SELECT pg_get_userbyid(nspowner) INTO owner_name FROM pg_namespace WHERE nspname='${s}';
  IF owner_name IS NULL OR current_user::text<>owner_name OR session_user::text NOT IN ('pilot_api','pilot_reviewer',owner_name)
    OR NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM tenant_value THEN
    RAISE EXCEPTION 'The authenticated session cannot inspect these tenant reviews.' USING ERRCODE='42501';
  END IF;
  IF tenant_value IS NULL OR tenant_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$' OR action_value IS NULL OR action_value !~ '^[a-f0-9]{64}$'
    OR (session_user::text<>owner_name AND at_value IS NOT NULL) THEN RAISE EXCEPTION 'Invalid current review query.' USING ERRCODE='22023'; END IF;
  effective_at:=COALESCE(at_value,clock_timestamp());
  IF NOT isfinite(effective_at) THEN RAISE EXCEPTION 'Invalid review time.' USING ERRCODE='22023'; END IF;
  RETURN QUERY
  WITH latest AS (
    SELECT DISTINCT ON (r.kind) r.kind,r.decision,r.seq,r.expires_at
    FROM ${s}.action_review r WHERE r.tenant_id=tenant_value AND r.action_digest=action_value AND r.reviewed_at<=effective_at
    ORDER BY r.kind,r.reviewed_at DESC,r.seq DESC
  )
  SELECT latest.kind,latest.decision FROM latest
  WHERE latest.expires_at>effective_at AND NOT EXISTS (
    SELECT 1 FROM ${s}.action_review_revocation revoked WHERE revoked.tenant_id=tenant_value AND revoked.review_seq=latest.seq AND revoked.revoked_at<=effective_at
  );
END
$current_reviews$;
`
}
