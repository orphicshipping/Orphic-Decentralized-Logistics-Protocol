/** Durable product custody stays inside the existing coordination schema.
 * Package content is unadmitted; release requires the existing exact-action reviews. */
export function productSchemaSql(s: string): string {
  if (s !== "scale_runtime") throw new Error("Unexpected product schema.")
  return `
CREATE TABLE IF NOT EXISTS ${s}.product_package (
  tenant_id text NOT NULL REFERENCES ${s}.tenant_quota(tenant_id),
  package_id text NOT NULL, version text NOT NULL, draft jsonb NOT NULL,
  manifest jsonb NOT NULL, digest text NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,package_id,version), UNIQUE (tenant_id,digest)
);
CREATE TABLE IF NOT EXISTS ${s}.product_grant (
  tenant_id text NOT NULL, grant_id text NOT NULL, package_digest text NOT NULL,
  draft jsonb NOT NULL, grant_record jsonb NOT NULL, action_digest text NOT NULL, created_by text NOT NULL, issued_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,grant_id),
  FOREIGN KEY (tenant_id,package_digest) REFERENCES ${s}.product_package(tenant_id,digest),
  FOREIGN KEY (action_digest,tenant_id) REFERENCES ${s}.action_proposal(action_digest,tenant_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS ${s}.product_grant_revocation (
  tenant_id text NOT NULL, grant_id text NOT NULL, revoked_at timestamptz NOT NULL, revoked_by text NOT NULL, reason text NOT NULL,
  PRIMARY KEY (tenant_id,grant_id), FOREIGN KEY (tenant_id,grant_id) REFERENCES ${s}.product_grant(tenant_id,grant_id)
);
CREATE TABLE IF NOT EXISTS ${s}.product_delivery (
  tenant_id text NOT NULL, delivery_id text NOT NULL, grant_id text NOT NULL, package_digest text NOT NULL,
  recipient_id text NOT NULL, receipt jsonb NOT NULL, bundle_digest text NOT NULL, delivered_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,delivery_id),
  FOREIGN KEY (tenant_id,grant_id) REFERENCES ${s}.product_grant(tenant_id,grant_id),
  FOREIGN KEY (tenant_id,package_digest) REFERENCES ${s}.product_package(tenant_id,digest)
);
CREATE INDEX IF NOT EXISTS product_delivery_package ON ${s}.product_delivery (tenant_id,package_digest,delivered_at,delivery_id);
CREATE TABLE IF NOT EXISTS ${s}.product_delivery_ack (
  tenant_id text NOT NULL, delivery_id text NOT NULL, recipient_id text NOT NULL, acknowledgement jsonb NOT NULL, acknowledged_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,delivery_id), FOREIGN KEY (tenant_id,delivery_id) REFERENCES ${s}.product_delivery(tenant_id,delivery_id)
);
CREATE TABLE IF NOT EXISTS ${s}.product_correction (
  tenant_id text NOT NULL, correction_id text NOT NULL, package_digest text NOT NULL, draft jsonb NOT NULL,
  correction jsonb NOT NULL, digest text NOT NULL, created_by text NOT NULL, created_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,correction_id), UNIQUE (tenant_id,digest),
  FOREIGN KEY (tenant_id,package_digest) REFERENCES ${s}.product_package(tenant_id,digest)
);
CREATE INDEX IF NOT EXISTS product_correction_package ON ${s}.product_correction (tenant_id,package_digest,created_at,correction_id);
CREATE TABLE IF NOT EXISTS ${s}.product_correction_notice (
  tenant_id text NOT NULL, correction_id text NOT NULL, delivery_id text NOT NULL, recipient_id text NOT NULL,
  notice jsonb NOT NULL, digest text NOT NULL,
  PRIMARY KEY (tenant_id,correction_id,delivery_id),
  FOREIGN KEY (tenant_id,correction_id) REFERENCES ${s}.product_correction(tenant_id,correction_id),
  FOREIGN KEY (tenant_id,delivery_id) REFERENCES ${s}.product_delivery(tenant_id,delivery_id)
);
CREATE TABLE IF NOT EXISTS ${s}.product_correction_ack (
  tenant_id text NOT NULL, correction_id text NOT NULL, delivery_id text NOT NULL, recipient_id text NOT NULL,
  acknowledgement jsonb NOT NULL, acknowledged_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id,correction_id,delivery_id),
  FOREIGN KEY (tenant_id,correction_id,delivery_id) REFERENCES ${s}.product_correction_notice(tenant_id,correction_id,delivery_id)
);

DO $product_policies$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['product_package','product_grant','product_grant_revocation','product_delivery','product_delivery_ack','product_correction','product_correction_notice','product_correction_ack'] LOOP
    EXECUTE format('ALTER TABLE ${s}.%I ENABLE ROW LEVEL SECURITY',name);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='${s}' AND tablename=name AND policyname=name||'_isolation') THEN
      EXECUTE format('CREATE POLICY %I ON ${s}.%I USING (tenant_id=NULLIF(current_setting(''app.tenant_id'',true),''''))',name||'_isolation',name);
    END IF;
  END LOOP;
END
$product_policies$;

CREATE OR REPLACE FUNCTION ${s}.product_keys_v1(value jsonb, keys text[])
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $keys$
  SELECT CASE WHEN jsonb_typeof(value)='object' THEN ARRAY(SELECT jsonb_object_keys(value) ORDER BY 1)=keys ELSE false END
$keys$;
CREATE OR REPLACE FUNCTION ${s}.product_hash_v1(value jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $hash$
  SELECT encode(sha256(convert_to(${s}.canonical_jsonb_v1(value),'UTF8')),'hex')
$hash$;
CREATE OR REPLACE FUNCTION ${s}.product_time_v1(value timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $time$
  SELECT to_char(value AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$time$;
CREATE OR REPLACE FUNCTION ${s}.product_guard_v1(tenant_value text, subject_value text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(nspowner) INTO owner_name FROM pg_namespace WHERE nspname='${s}';
  IF owner_name IS NULL OR current_user::text<>owner_name OR session_user::text NOT IN ('pilot_api',owner_name)
    OR NULLIF(current_setting('app.tenant_id',true),'') IS DISTINCT FROM tenant_value THEN
    RAISE EXCEPTION 'The authenticated session cannot use this tenant product capability.' USING ERRCODE='42501';
  END IF;
  IF tenant_value IS NULL OR tenant_value !~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$' OR subject_value IS NULL
    OR length(subject_value) NOT BETWEEN 1 AND 256 OR btrim(subject_value)<>subject_value OR subject_value ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'Invalid product tenant or subject.' USING ERRCODE='22023'; END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION ${s}.valid_product_audit_v1(tenant_value text,subject_value text,action_value text,resource_value text,outcome_value text,detail_value jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $audit_guard$
BEGIN
  IF action_value='package.create' AND outcome_value='succeeded' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_package p WHERE p.tenant_id=tenant_value AND resource_value='packages/'||p.digest
      AND p.created_by=subject_value AND detail_value=jsonb_build_object('packageDigest',p.digest,'standing','UNADMITTED','authoritative',false));
  ELSIF action_value='package.grant.propose' AND outcome_value='succeeded' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_grant g WHERE g.tenant_id=tenant_value AND resource_value='grants/'||g.grant_id
      AND g.created_by=subject_value AND detail_value=jsonb_build_object('actionDigest',g.action_digest,'packageDigest',g.package_digest));
  ELSIF action_value='package.grant.revoke' AND outcome_value='succeeded' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_grant_revocation r WHERE r.tenant_id=tenant_value AND resource_value='grants/'||r.grant_id
      AND r.revoked_by=subject_value AND detail_value=jsonb_build_object('grantId',r.grant_id,'revokedAt',${s}.product_time_v1(r.revoked_at)));
  ELSIF action_value='package.delivery' AND outcome_value='allowed' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_delivery d JOIN ${s}.read_receipt receipt ON receipt.tenant_id=d.tenant_id
      WHERE d.tenant_id=tenant_value AND resource_value='deliveries/'||d.delivery_id AND d.recipient_id=subject_value
        AND receipt.subject=subject_value AND receipt.resource=resource_value AND receipt.surface='api' AND receipt.decision='ALLOWED'
        AND receipt.result_digest=d.bundle_digest AND receipt.receipt_hash=detail_value->>'readReceiptHash'
        AND detail_value=jsonb_build_object('bundleDigest',d.bundle_digest,'readReceiptHash',receipt.receipt_hash,'standing','UNADMITTED'));
  ELSIF action_value='package.delivery.ack' AND outcome_value='succeeded' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_delivery_ack a WHERE a.tenant_id=tenant_value AND a.recipient_id=subject_value
      AND resource_value='deliveries/'||a.delivery_id||'/ack' AND detail_value=jsonb_build_object('acknowledgementDigest',a.acknowledgement->>'digest'));
  ELSIF action_value='package.correction.create' AND outcome_value='succeeded' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_correction c WHERE c.tenant_id=tenant_value AND c.created_by=subject_value
      AND resource_value='corrections/'||c.correction_id AND detail_value=jsonb_build_object('correctionDigest',c.digest,'packageDigest',c.package_digest));
  ELSIF action_value='package.correction.ack' AND outcome_value='succeeded' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_correction_ack a WHERE a.tenant_id=tenant_value AND a.recipient_id=subject_value
      AND resource_value='corrections/'||a.correction_id||'/deliveries/'||a.delivery_id||'/ack'
      AND detail_value=jsonb_build_object('acknowledgementDigest',a.acknowledgement->>'digest'));
  ELSIF action_value IN ('package.metadata.read','package.correction.read','package.correction.notice.read') AND outcome_value='allowed' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.read_receipt receipt WHERE receipt.tenant_id=tenant_value AND receipt.subject=subject_value
      AND receipt.resource=resource_value AND receipt.surface='api' AND receipt.decision='ALLOWED'
      AND receipt.purpose=CASE action_value WHEN 'package.metadata.read' THEN 'package-management' WHEN 'package.correction.read' THEN 'package-correction-inspection' ELSE 'package-correction-notice' END
      AND receipt.result_digest=detail_value->>'resultDigest' AND receipt.receipt_hash=detail_value->>'readReceiptHash'
      AND detail_value=jsonb_build_object('resultDigest',receipt.result_digest,'readReceiptHash',receipt.receipt_hash));
  END IF;
  RETURN false;
END
$audit_guard$;

CREATE OR REPLACE FUNCTION ${s}.valid_product_read_v1(tenant_value text,subject_value text,purpose_value text,resource_value text,digest_value text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $read_guard$
BEGIN
  -- Bind the resource before interpreting the purpose label. A customer grant
  -- may use a label also used by an internal metadata purpose without gaining
  -- metadata privileges or losing its own exact delivery-read custody.
  IF left(resource_value,11)='deliveries/' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_delivery d JOIN ${s}.product_grant g ON g.tenant_id=d.tenant_id AND g.grant_id=d.grant_id
      WHERE d.tenant_id=tenant_value AND d.delivery_id=substring(resource_value FROM 12) AND d.recipient_id=subject_value
        AND g.grant_record->>'purpose'=purpose_value AND d.bundle_digest=digest_value);
  ELSIF purpose_value='package-management' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_package p WHERE p.tenant_id=tenant_value AND p.package_id=split_part(resource_value,'/',2) AND p.version=split_part(resource_value,'/',3)
      AND resource_value='packages/'||p.package_id||'/'||p.version);
  ELSIF purpose_value='package-correction-inspection' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_correction c WHERE c.tenant_id=tenant_value AND c.correction_id=split_part(resource_value,'/',2) AND resource_value='corrections/'||c.correction_id);
  ELSIF purpose_value='package-correction-notice' THEN
    RETURN EXISTS (SELECT 1 FROM ${s}.product_correction_notice n WHERE n.tenant_id=tenant_value AND n.correction_id=split_part(resource_value,'/',2) AND n.delivery_id=split_part(resource_value,'/',4) AND n.recipient_id=subject_value
      AND resource_value='corrections/'||n.correction_id||'/deliveries/'||n.delivery_id);
  END IF;
  RETURN false;
END
$read_guard$;

CREATE OR REPLACE FUNCTION ${s}.api_product_create_package_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $package_create$
DECLARE prior ${s}.product_package%ROWTYPE; member jsonb; dependency jsonb; source jsonb; body jsonb; manifest_value jsonb; digest_value text; at_value timestamptz;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['id','members','version']) OR octet_length(input_value::text)>131072
    OR jsonb_typeof(input_value->'id')<>'string' OR COALESCE(input_value->>'id','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR jsonb_typeof(input_value->'version')<>'string' OR COALESCE(input_value->>'version','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'
    OR jsonb_typeof(input_value->'members')<>'array' THEN RAISE EXCEPTION 'Invalid package draft.' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(input_value->'members') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid package member count.' USING ERRCODE='22023'; END IF;
  FOR member IN SELECT value FROM jsonb_array_elements(input_value->'members') LOOP
    IF NOT ${s}.product_keys_v1(member,ARRAY['dependsOn','digest','id','source'])
      OR jsonb_typeof(member->'id')<>'string' OR COALESCE(member->>'id','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
      OR jsonb_typeof(member->'digest')<>'string' OR COALESCE(member->>'digest','') !~ '^[a-f0-9]{64}$'
      OR jsonb_typeof(member->'dependsOn')<>'array' THEN RAISE EXCEPTION 'Invalid package member.' USING ERRCODE='22023'; END IF;
    IF jsonb_array_length(member->'dependsOn')>100 THEN RAISE EXCEPTION 'Package dependency bound exceeded.' USING ERRCODE='22023'; END IF;
    FOR dependency IN SELECT value FROM jsonb_array_elements(member->'dependsOn') LOOP
      IF jsonb_typeof(dependency)<>'string' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(input_value->'members') candidate WHERE candidate->'id'=dependency)
      THEN RAISE EXCEPTION 'Package dependency is outside exact membership.' USING ERRCODE='22023'; END IF;
    END LOOP;
    source:=member->'source';
    IF NOT COALESCE((
      (${s}.product_keys_v1(source,ARRAY['kind','observationDigest','observationId']) AND source->>'kind'='observation'
        AND jsonb_typeof(source->'observationId')='string' AND COALESCE(source->>'observationId','') ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
        AND jsonb_typeof(source->'observationDigest')='string' AND COALESCE(source->>'observationDigest','') ~ '^sha256:[a-f0-9]{64}$')
      OR (${s}.product_keys_v1(source,ARRAY['jobId','kind','outputDigest']) AND source->>'kind'='compute-result'
        AND jsonb_typeof(source->'jobId')='string' AND COALESCE(source->>'jobId','') ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
        AND jsonb_typeof(source->'outputDigest')='string' AND COALESCE(source->>'outputDigest','') ~ '^[a-f0-9]{64}$')
      OR (${s}.product_keys_v1(source,ARRAY['claimDigest','claimId','entityId','kind']) AND source->>'kind'='temporal-claim'
        AND jsonb_typeof(source->'claimId')='string' AND COALESCE(source->>'claimId','') ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
        AND jsonb_typeof(source->'entityId')='string' AND COALESCE(source->>'entityId','') ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
        AND jsonb_typeof(source->'claimDigest')='string' AND COALESCE(source->>'claimDigest','') ~ '^[a-f0-9]{64}$')
    ),false) THEN RAISE EXCEPTION 'Invalid retained package source.' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(input_value->'members'))<>jsonb_array_length(input_value->'members')
  THEN RAISE EXCEPTION 'Package member identities repeat.' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('product:'||tenant_value));
  SELECT p.* INTO prior FROM ${s}.product_package p WHERE p.tenant_id=tenant_value AND p.package_id=input_value->>'id' AND p.version=input_value->>'version';
  IF FOUND THEN
    IF prior.draft<>input_value THEN RAISE EXCEPTION 'Package version has different immutable membership.' USING ERRCODE='P1202'; END IF;
    RETURN jsonb_build_object('package',prior.manifest,'duplicate',true);
  END IF;
  at_value:=date_trunc('milliseconds',clock_timestamp());
  body:=jsonb_build_object('contract','product.delivery-package.v1','id',input_value->>'id','tenantId',tenant_value,'version',input_value->>'version','members',input_value->'members','createdAt',${s}.product_time_v1(at_value));
  digest_value:=${s}.product_hash_v1(body); manifest_value:=body||jsonb_build_object('digest',digest_value);
  INSERT INTO ${s}.product_package(tenant_id,package_id,version,draft,manifest,digest,created_by,created_at)
  VALUES(tenant_value,input_value->>'id',input_value->>'version',input_value,manifest_value,digest_value,subject_value,at_value);
  PERFORM ${s}.api_append_audit_v1(tenant_value,subject_value,'pilot-api','package.create','packages/'||digest_value,'succeeded',jsonb_build_object('packageDigest',digest_value,'standing','UNADMITTED','authoritative',false),NULL);
  RETURN jsonb_build_object('package',manifest_value,'duplicate',false);
END
$package_create$;

CREATE OR REPLACE FUNCTION ${s}.api_product_get_package_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $package_get$
DECLARE manifest_value jsonb;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['packageId','version']) THEN RAISE EXCEPTION 'Invalid package query.' USING ERRCODE='22023'; END IF;
  SELECT p.manifest INTO manifest_value FROM ${s}.product_package p WHERE p.tenant_id=tenant_value AND p.package_id=input_value->>'packageId' AND p.version=input_value->>'version';
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant package does not exist.' USING ERRCODE='P1204'; END IF;
  RETURN jsonb_build_object('package',manifest_value);
END
$package_get$;

CREATE OR REPLACE FUNCTION ${s}.api_product_propose_grant_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $grant_propose$
DECLARE prior ${s}.product_grant%ROWTYPE; package_row ${s}.product_package%ROWTYPE; at_value timestamptz; expiry timestamptz; grant_value jsonb; payload_value jsonb; action_value jsonb; input_hash text; action_hash text;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['evidence','expiresAt','id','packageId','purpose','recipientId','version']) OR octet_length(input_value::text)>4096
    OR jsonb_typeof(input_value->'id')<>'string' OR COALESCE(input_value->>'id','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR jsonb_typeof(input_value->'recipientId')<>'string' OR length(COALESCE(input_value->>'recipientId','')) NOT BETWEEN 1 AND 256 OR input_value->>'recipientId' ~ '[[:cntrl:]]'
    OR btrim(input_value->>'recipientId')<>input_value->>'recipientId'
    OR jsonb_typeof(input_value->'purpose')<>'string' OR length(COALESCE(input_value->>'purpose','')) NOT BETWEEN 1 AND 128 OR input_value->>'purpose' ~ '[[:cntrl:]]'
    OR btrim(input_value->>'purpose')<>input_value->>'purpose'
    OR COALESCE(input_value->>'purpose','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR jsonb_typeof(input_value->'packageId')<>'string' OR COALESCE(input_value->>'packageId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR jsonb_typeof(input_value->'version')<>'string' OR COALESCE(input_value->>'version','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'
    OR NOT ${s}.product_keys_v1(input_value->'evidence',ARRAY['observationDigest','observationId'])
    OR jsonb_typeof(input_value->'evidence'->'observationId')<>'string' OR COALESCE(input_value->'evidence'->>'observationId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR jsonb_typeof(input_value->'evidence'->'observationDigest')<>'string' OR COALESCE(input_value->'evidence'->>'observationDigest','') !~ '^sha256:[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'Invalid product grant draft.' USING ERRCODE='22023'; END IF;
  SELECT p.* INTO package_row FROM ${s}.product_package p WHERE p.tenant_id=tenant_value AND p.package_id=input_value->>'packageId' AND p.version=input_value->>'version' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant package does not exist.' USING ERRCODE='P1204'; END IF;
  IF EXISTS(SELECT 1 FROM ${s}.product_correction c WHERE c.tenant_id=tenant_value AND c.package_digest=package_row.digest) THEN RAISE EXCEPTION 'Corrected packages cannot receive new delivery grants.' USING ERRCODE='P1209'; END IF;
  SELECT g.* INTO prior FROM ${s}.product_grant g WHERE g.tenant_id=tenant_value AND g.grant_id=input_value->>'id';
  IF FOUND THEN
    IF prior.draft<>input_value THEN RAISE EXCEPTION 'Grant identity has different immutable bindings.' USING ERRCODE='P1202'; END IF;
    SELECT jsonb_build_object('contract','pilot.action.v1','tenantId',tenant_value,'action',p.action_type,'resource',p.resource,'scope',p.scope,'purpose',p.purpose,'inputDigest',p.input_digest,'actionDigest',p.action_digest) INTO action_value FROM ${s}.action_proposal p WHERE p.action_digest=prior.action_digest;
    RETURN jsonb_build_object('grant',prior.grant_record,'action',action_value,'duplicate',true);
  END IF;
  at_value:=date_trunc('milliseconds',clock_timestamp());
  BEGIN
    expiry:=(input_value->>'expiresAt')::timestamptz;
    IF expiry IS NULL OR NOT isfinite(expiry) OR expiry<=at_value OR expiry>at_value+interval '90 days' OR input_value->>'expiresAt'<>${s}.product_time_v1(expiry) THEN RAISE EXCEPTION 'Invalid grant expiry.'; END IF;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Invalid grant expiry.' USING ERRCODE='22023'; END;
  grant_value:=jsonb_build_object('id',input_value->>'id','tenantId',tenant_value,'recipientId',input_value->>'recipientId','packageId',package_row.package_id,'packageDigest',package_row.digest,'purpose',input_value->>'purpose','issuedAt',${s}.product_time_v1(at_value),'expiresAt',${s}.product_time_v1(expiry),'revokedAt',NULL,'evidenceDigest',substring(input_value->'evidence'->>'observationDigest' FROM 8));
  payload_value:=jsonb_build_object('request',input_value,'packageDigest',package_row.digest);
  input_hash:=${s}.product_hash_v1(payload_value);
  action_value:=jsonb_build_object('contract','pilot.action.v1','tenantId',tenant_value,'action','product.delivery','resource','packages/'||package_row.package_id||'/'||package_row.version||'/grants/'||(input_value->>'id'),'scope','package:'||package_row.digest,'purpose',input_value->>'purpose','inputDigest',input_hash);
  action_hash:=${s}.product_hash_v1(action_value);
  INSERT INTO ${s}.product_grant(tenant_id,grant_id,package_digest,draft,grant_record,action_digest,created_by,issued_at)
  VALUES(tenant_value,input_value->>'id',package_row.digest,input_value,grant_value,action_hash,subject_value,at_value);
  PERFORM ${s}.api_record_action_proposal_v1(action_hash,tenant_value,'product.delivery',action_value->>'resource',action_value->>'scope',action_value->>'purpose',input_hash,subject_value,payload_value,NULL);
  PERFORM ${s}.api_append_audit_v1(tenant_value,subject_value,'pilot-api','package.grant.propose','grants/'||(input_value->>'id'),'succeeded',jsonb_build_object('actionDigest',action_hash,'packageDigest',package_row.digest),NULL);
  RETURN jsonb_build_object('grant',grant_value,'action',action_value||jsonb_build_object('actionDigest',action_hash),'duplicate',false);
END
$grant_propose$;

CREATE OR REPLACE FUNCTION ${s}.product_authorized_context_v1(tenant_value text,subject_value text,grant_id_value text,lock_value boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $delivery_context$
DECLARE g ${s}.product_grant%ROWTYPE; p ${s}.product_package%ROWTYPE; at_value timestamptz; approved_count integer;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  SELECT row.* INTO g FROM ${s}.product_grant row WHERE row.tenant_id=tenant_value AND row.grant_id=grant_id_value;
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant grant does not exist.' USING ERRCODE='P1204'; END IF;
  IF lock_value THEN
    SELECT row.* INTO p FROM ${s}.product_package row WHERE row.tenant_id=tenant_value AND row.digest=g.package_digest FOR UPDATE;
    SELECT row.* INTO g FROM ${s}.product_grant row WHERE row.tenant_id=tenant_value AND row.grant_id=grant_id_value FOR UPDATE;
    PERFORM 1 FROM ${s}.action_proposal proposal WHERE proposal.action_digest=g.action_digest AND proposal.tenant_id=tenant_value FOR UPDATE;
  ELSE SELECT row.* INTO p FROM ${s}.product_package row WHERE row.tenant_id=tenant_value AND row.digest=g.package_digest; END IF;
  at_value:=clock_timestamp();
  IF NOT EXISTS(SELECT 1 FROM ${s}.action_proposal proposal WHERE proposal.action_digest=g.action_digest AND proposal.tenant_id=tenant_value AND proposal.state='HELD' AND proposal.action_type='product.delivery') THEN RAISE EXCEPTION 'The delivery proposal is cancelled or refused.' USING ERRCODE='P1205'; END IF;
  IF g.grant_record->>'recipientId'<>subject_value OR (g.grant_record->>'issuedAt')::timestamptz>at_value OR (g.grant_record->>'expiresAt')::timestamptz<=at_value
    OR EXISTS(SELECT 1 FROM ${s}.product_grant_revocation r WHERE r.tenant_id=tenant_value AND r.grant_id=grant_id_value)
  THEN RAISE EXCEPTION 'The exact recipient grant is not current.' USING ERRCODE='P1203'; END IF;
  IF EXISTS(SELECT 1 FROM ${s}.product_correction c WHERE c.tenant_id=tenant_value AND c.package_digest=p.digest) THEN RAISE EXCEPTION 'The package has a recorded correction; new delivery is held.' USING ERRCODE='P1209'; END IF;
  SELECT count(*) INTO approved_count FROM ${s}.current_action_reviews_v1(tenant_value,g.action_digest,NULL) verdict WHERE verdict.decision='APPROVED';
  IF approved_count<>4 THEN RAISE EXCEPTION 'Exact delivery action reviews are incomplete or revoked.' USING ERRCODE='P1205'; END IF;
  RETURN jsonb_build_object('package',p.manifest,'grant',g.grant_record,'actionDigest',g.action_digest);
END
$delivery_context$;

CREATE OR REPLACE FUNCTION ${s}.api_product_authorize_delivery_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $authorize_delivery$
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['grantId']) OR jsonb_typeof(input_value->'grantId')<>'string' OR COALESCE(input_value->>'grantId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$' THEN RAISE EXCEPTION 'Invalid grant query.' USING ERRCODE='22023'; END IF;
  RETURN ${s}.product_authorized_context_v1(tenant_value,subject_value,input_value->>'grantId',false);
END
$authorize_delivery$;

CREATE OR REPLACE FUNCTION ${s}.api_product_revoke_grant_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $revoke_grant$
DECLARE g ${s}.product_grant%ROWTYPE; prior ${s}.product_grant_revocation%ROWTYPE; at_value timestamptz;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['grantId','reason']) OR jsonb_typeof(input_value->'reason')<>'string'
    OR length(COALESCE(input_value->>'reason','')) NOT BETWEEN 1 AND 2000 OR input_value->>'reason' ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'Invalid grant revocation.' USING ERRCODE='22023'; END IF;
  SELECT row.* INTO g FROM ${s}.product_grant row WHERE row.tenant_id=tenant_value AND row.grant_id=input_value->>'grantId' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant grant does not exist.' USING ERRCODE='P1204'; END IF;
  SELECT r.* INTO prior FROM ${s}.product_grant_revocation r WHERE r.tenant_id=tenant_value AND r.grant_id=g.grant_id;
  IF FOUND THEN
    IF prior.revoked_by<>subject_value OR prior.reason<>input_value->>'reason' THEN RAISE EXCEPTION 'Grant revocation conflicts with recorded custody.' USING ERRCODE='P1202'; END IF;
    RETURN jsonb_build_object('grantId',g.grant_id,'revokedAt',${s}.product_time_v1(prior.revoked_at),'duplicate',true);
  END IF;
  at_value:=date_trunc('milliseconds',clock_timestamp());
  INSERT INTO ${s}.product_grant_revocation VALUES(tenant_value,g.grant_id,at_value,subject_value,input_value->>'reason');
  PERFORM ${s}.api_append_audit_v1(tenant_value,subject_value,'pilot-api','package.grant.revoke','grants/'||g.grant_id,'succeeded',jsonb_build_object('grantId',g.grant_id,'revokedAt',${s}.product_time_v1(at_value)),NULL);
  RETURN jsonb_build_object('grantId',g.grant_id,'revokedAt',${s}.product_time_v1(at_value),'duplicate',false);
END
$revoke_grant$;

CREATE OR REPLACE FUNCTION ${s}.api_product_commit_delivery_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $commit_delivery$
DECLARE context jsonb; manifest_value jsonb; grant_value jsonb; prior ${s}.product_delivery%ROWTYPE;
  at_value timestamptz; body jsonb; receipt_value jsonb; duplicate_value boolean:=false; read_seq bigint; read_hash text;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['bundleDigest','deliveryId','grantId','purpose'])
    OR jsonb_typeof(input_value->'deliveryId')<>'string' OR COALESCE(input_value->>'deliveryId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR jsonb_typeof(input_value->'grantId')<>'string' OR COALESCE(input_value->>'grantId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR jsonb_typeof(input_value->'bundleDigest')<>'string' OR COALESCE(input_value->>'bundleDigest','') !~ '^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'Invalid delivery commitment.' USING ERRCODE='22023'; END IF;
  context:=${s}.product_authorized_context_v1(tenant_value,subject_value,input_value->>'grantId',true);
  manifest_value:=context->'package'; grant_value:=context->'grant';
  IF input_value->>'purpose' IS DISTINCT FROM grant_value->>'purpose' THEN RAISE EXCEPTION 'Delivery purpose does not match its grant.' USING ERRCODE='P1203'; END IF;
  SELECT row.* INTO prior FROM ${s}.product_delivery row WHERE row.tenant_id=tenant_value AND row.delivery_id=input_value->>'deliveryId';
  IF FOUND THEN
    IF prior.grant_id<>input_value->>'grantId' OR prior.bundle_digest<>input_value->>'bundleDigest' OR prior.recipient_id<>subject_value OR prior.package_digest<>manifest_value->>'digest'
    THEN RAISE EXCEPTION 'Delivery identity has different immutable custody.' USING ERRCODE='P1202'; END IF;
    receipt_value:=prior.receipt; duplicate_value:=true;
  ELSE
    IF (SELECT count(*) FROM ${s}.product_delivery d WHERE d.tenant_id=tenant_value AND d.package_digest=manifest_value->>'digest')>=1000 THEN RAISE EXCEPTION 'Package recipient receipt bound exceeded.' USING ERRCODE='P1213'; END IF;
    at_value:=date_trunc('milliseconds',clock_timestamp());
    body:=jsonb_build_object('contract','product.delivery-receipt.v1','id',input_value->>'deliveryId','tenantId',tenant_value,'recipientId',subject_value,'packageId',manifest_value->>'id','packageDigest',manifest_value->>'digest','grantId',input_value->>'grantId','purpose',grant_value->>'purpose','deliveredAt',${s}.product_time_v1(at_value),'acknowledgedAt',NULL);
    receipt_value:=body||jsonb_build_object('digest',${s}.product_hash_v1(body));
    INSERT INTO ${s}.product_delivery VALUES(tenant_value,input_value->>'deliveryId',input_value->>'grantId',manifest_value->>'digest',subject_value,receipt_value,input_value->>'bundleDigest',at_value);
  END IF;
  -- Every response, including a logical-delivery retry, records a fresh read.
  SELECT receipt_seq,receipt_hash INTO read_seq,read_hash FROM ${s}.record_read_receipt_v1(tenant_value,subject_value,'api',grant_value->>'purpose','deliveries/'||(input_value->>'deliveryId'),'ALLOWED',input_value->>'bundleDigest',jsonb_array_length(manifest_value->'members'),NULL);
  PERFORM ${s}.api_append_audit_v1(tenant_value,subject_value,'pilot-api','package.delivery','deliveries/'||(input_value->>'deliveryId'),'allowed',jsonb_build_object('bundleDigest',input_value->>'bundleDigest','readReceiptHash',read_hash,'standing','UNADMITTED'),NULL);
  RETURN jsonb_build_object('receipt',receipt_value,'duplicate',duplicate_value,'readReceipt',jsonb_build_object('seq',read_seq,'receiptHash',read_hash));
END
$commit_delivery$;

CREATE OR REPLACE FUNCTION ${s}.api_product_ack_delivery_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $ack_delivery$
DECLARE delivery ${s}.product_delivery%ROWTYPE; prior ${s}.product_delivery_ack%ROWTYPE; body jsonb; ack_value jsonb; at_value timestamptz;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['deliveryId','receiptDigest']) OR jsonb_typeof(input_value->'receiptDigest')<>'string'
    OR COALESCE(input_value->>'receiptDigest','') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid delivery acknowledgement.' USING ERRCODE='22023'; END IF;
  SELECT d.* INTO delivery FROM ${s}.product_delivery d WHERE d.tenant_id=tenant_value AND d.delivery_id=input_value->>'deliveryId' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant delivery does not exist.' USING ERRCODE='P1204'; END IF;
  IF delivery.recipient_id<>subject_value OR delivery.receipt->>'digest'<>input_value->>'receiptDigest' THEN RAISE EXCEPTION 'Acknowledgement does not match the exact recipient receipt.' USING ERRCODE='P1203'; END IF;
  SELECT a.* INTO prior FROM ${s}.product_delivery_ack a WHERE a.tenant_id=tenant_value AND a.delivery_id=delivery.delivery_id;
  IF FOUND THEN RETURN jsonb_build_object('acknowledgement',prior.acknowledgement,'duplicate',true); END IF;
  at_value:=date_trunc('milliseconds',clock_timestamp());
  IF at_value<delivery.delivered_at THEN RAISE EXCEPTION 'The acknowledgement clock precedes the released receipt.' USING ERRCODE='P1214'; END IF;
  body:=jsonb_build_object('contract','product.delivery-ack.v1','tenantId',tenant_value,'deliveryId',delivery.delivery_id,'deliveryReceiptDigest',delivery.receipt->>'digest','recipientId',subject_value,'acknowledgedAt',${s}.product_time_v1(at_value));
  ack_value:=body||jsonb_build_object('digest',${s}.product_hash_v1(body));
  INSERT INTO ${s}.product_delivery_ack VALUES(tenant_value,delivery.delivery_id,subject_value,ack_value,at_value);
  PERFORM ${s}.api_append_audit_v1(tenant_value,subject_value,'pilot-api','package.delivery.ack','deliveries/'||delivery.delivery_id||'/ack','succeeded',jsonb_build_object('acknowledgementDigest',ack_value->>'digest'),NULL);
  RETURN jsonb_build_object('acknowledgement',ack_value,'duplicate',false);
END
$ack_delivery$;

CREATE OR REPLACE FUNCTION ${s}.api_product_create_correction_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $create_correction$
DECLARE p ${s}.product_package%ROWTYPE; prior ${s}.product_correction%ROWTYPE; replacement_digest text;
  member jsonb; at_value timestamptz; body jsonb; correction_value jsonb; correction_hash text;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['correctedMemberIds','evidence','id','packageId','replacementPackage','version']) OR octet_length(input_value::text)>32768
    OR jsonb_typeof(input_value->'id')<>'string' OR COALESCE(input_value->>'id','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR jsonb_typeof(input_value->'packageId')<>'string' OR COALESCE(input_value->>'packageId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
    OR jsonb_typeof(input_value->'version')<>'string' OR COALESCE(input_value->>'version','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'
    OR jsonb_typeof(input_value->'correctedMemberIds')<>'array'
    OR NOT ${s}.product_keys_v1(input_value->'evidence',ARRAY['observationDigest','observationId'])
    OR jsonb_typeof(input_value->'evidence'->'observationId')<>'string' OR COALESCE(input_value->'evidence'->>'observationId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$'
    OR jsonb_typeof(input_value->'evidence'->'observationDigest')<>'string' OR COALESCE(input_value->'evidence'->>'observationDigest','') !~ '^sha256:[a-f0-9]{64}$'
    OR jsonb_typeof(input_value->'replacementPackage') NOT IN ('null','object')
  THEN RAISE EXCEPTION 'Invalid package correction.' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(input_value->'correctedMemberIds') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid correction membership count.' USING ERRCODE='22023'; END IF;
  SELECT row.* INTO p FROM ${s}.product_package row WHERE row.tenant_id=tenant_value AND row.package_id=input_value->>'packageId' AND row.version=input_value->>'version' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant package does not exist.' USING ERRCODE='P1204'; END IF;
  FOR member IN SELECT value FROM jsonb_array_elements(input_value->'correctedMemberIds') LOOP
    IF jsonb_typeof(member)<>'string' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p.manifest->'members') m WHERE m->'id'=member) THEN RAISE EXCEPTION 'A correction names a member outside the package.' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF (SELECT count(DISTINCT value) FROM jsonb_array_elements(input_value->'correctedMemberIds'))<>jsonb_array_length(input_value->'correctedMemberIds') THEN RAISE EXCEPTION 'Correction member identities repeat.' USING ERRCODE='22023'; END IF;
  IF input_value->'replacementPackage'<>'null'::jsonb THEN
    IF NOT ${s}.product_keys_v1(input_value->'replacementPackage',ARRAY['packageId','version'])
      OR jsonb_typeof(input_value->'replacementPackage'->'packageId')<>'string' OR COALESCE(input_value->'replacementPackage'->>'packageId','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
      OR jsonb_typeof(input_value->'replacementPackage'->'version')<>'string' OR COALESCE(input_value->'replacementPackage'->>'version','') !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$'
    THEN RAISE EXCEPTION 'Invalid replacement package binding.' USING ERRCODE='22023'; END IF;
    SELECT row.digest INTO replacement_digest FROM ${s}.product_package row WHERE row.tenant_id=tenant_value
      AND row.package_id=input_value->'replacementPackage'->>'packageId' AND row.version=input_value->'replacementPackage'->>'version';
    IF NOT FOUND THEN RAISE EXCEPTION 'The tenant replacement package does not exist.' USING ERRCODE='P1204'; END IF;
    IF replacement_digest=p.digest THEN RAISE EXCEPTION 'Replacement must be a distinct retained package version.' USING ERRCODE='22023'; END IF;
  END IF;
  SELECT row.* INTO prior FROM ${s}.product_correction row WHERE row.tenant_id=tenant_value AND row.correction_id=input_value->>'id';
  IF FOUND THEN
    IF prior.draft<>input_value THEN RAISE EXCEPTION 'Correction identity has different immutable custody.' USING ERRCODE='P1202'; END IF;
    RETURN jsonb_build_object('correction',prior.correction,'duplicate',true);
  END IF;
  IF (SELECT count(*) FROM ${s}.product_correction row WHERE row.tenant_id=tenant_value AND row.package_digest=p.digest)>=100 THEN RAISE EXCEPTION 'Package correction bound exceeded.' USING ERRCODE='P1213'; END IF;
  at_value:=date_trunc('milliseconds',clock_timestamp());
  body:=input_value||jsonb_build_object('contract','product.correction.v1','tenantId',tenant_value,'packageDigest',p.digest,'replacementPackageDigest',replacement_digest,'createdAt',${s}.product_time_v1(at_value),'standing','PROPOSED','authoritative',false);
  correction_hash:=${s}.product_hash_v1(body); correction_value:=body||jsonb_build_object('digest',correction_hash);
  INSERT INTO ${s}.product_correction VALUES(tenant_value,input_value->>'id',p.digest,input_value,correction_value,correction_hash,subject_value,at_value);
  -- Delivery and correction creation lock the same immutable package row. A
  -- completed release is either included here or held before it can complete.
  INSERT INTO ${s}.product_correction_notice(tenant_id,correction_id,delivery_id,recipient_id,notice,digest)
  SELECT tenant_value,input_value->>'id',d.delivery_id,d.recipient_id,notice_body.value||jsonb_build_object('digest',${s}.product_hash_v1(notice_body.value)),${s}.product_hash_v1(notice_body.value)
  FROM ${s}.product_delivery d CROSS JOIN LATERAL (
    SELECT jsonb_build_object('contract','product.correction-notice.v1','tenantId',tenant_value,'correctionId',input_value->>'id','correctionDigest',correction_hash,
      'deliveryId',d.delivery_id,'deliveryReceiptDigest',d.receipt->>'digest','recipientId',d.recipient_id,'packageDigest',p.digest,
      'createdAt',${s}.product_time_v1(at_value),'standing','PROPOSED','authoritative',false) AS value
  ) notice_body WHERE d.tenant_id=tenant_value AND d.package_digest=p.digest;
  PERFORM ${s}.api_append_audit_v1(tenant_value,subject_value,'pilot-api','package.correction.create','corrections/'||(input_value->>'id'),'succeeded',jsonb_build_object('correctionDigest',correction_hash,'packageDigest',p.digest),NULL);
  RETURN jsonb_build_object('correction',correction_value,'duplicate',false);
END
$create_correction$;

CREATE OR REPLACE FUNCTION ${s}.api_product_get_correction_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $get_correction$
DECLARE c ${s}.product_correction%ROWTYPE; manifest_value jsonb; deliveries jsonb; notices jsonb; acknowledgements jsonb;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['correctionId']) THEN RAISE EXCEPTION 'Invalid correction query.' USING ERRCODE='22023'; END IF;
  SELECT row.* INTO c FROM ${s}.product_correction row WHERE row.tenant_id=tenant_value AND row.correction_id=input_value->>'correctionId';
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant correction does not exist.' USING ERRCODE='P1204'; END IF;
  IF (SELECT count(*) FROM ${s}.product_correction_notice n WHERE n.tenant_id=tenant_value AND n.correction_id=c.correction_id)>1000 THEN RAISE EXCEPTION 'Correction notice bound exceeded; no truncated closure is returned.' USING ERRCODE='P1213'; END IF;
  SELECT p.manifest INTO manifest_value FROM ${s}.product_package p WHERE p.tenant_id=tenant_value AND p.digest=c.package_digest;
  SELECT COALESCE(jsonb_agg(d.receipt ORDER BY d.delivery_id),'[]'::jsonb),COALESCE(jsonb_agg(n.notice ORDER BY n.delivery_id),'[]'::jsonb) INTO deliveries,notices
    FROM ${s}.product_correction_notice n JOIN ${s}.product_delivery d ON d.tenant_id=n.tenant_id AND d.delivery_id=n.delivery_id
    WHERE n.tenant_id=tenant_value AND n.correction_id=c.correction_id;
  SELECT COALESCE(jsonb_agg(a.acknowledgement ORDER BY a.delivery_id),'[]'::jsonb) INTO acknowledgements FROM ${s}.product_correction_ack a WHERE a.tenant_id=tenant_value AND a.correction_id=c.correction_id;
  RETURN jsonb_build_object('package',manifest_value,'correction',c.correction,'deliveries',deliveries,'notices',notices,'acknowledgements',acknowledgements);
END
$get_correction$;

CREATE OR REPLACE FUNCTION ${s}.api_product_get_notice_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $get_notice$
DECLARE n ${s}.product_correction_notice%ROWTYPE; correction_value jsonb; ack_value jsonb;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['correctionId','deliveryId']) THEN RAISE EXCEPTION 'Invalid correction notice query.' USING ERRCODE='22023'; END IF;
  SELECT row.* INTO n FROM ${s}.product_correction_notice row WHERE row.tenant_id=tenant_value AND row.correction_id=input_value->>'correctionId' AND row.delivery_id=input_value->>'deliveryId';
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant correction notice does not exist.' USING ERRCODE='P1204'; END IF;
  IF n.recipient_id<>subject_value THEN RAISE EXCEPTION 'This correction notice belongs to another recipient.' USING ERRCODE='P1203'; END IF;
  SELECT c.correction INTO correction_value FROM ${s}.product_correction c WHERE c.tenant_id=tenant_value AND c.correction_id=n.correction_id;
  SELECT a.acknowledgement INTO ack_value FROM ${s}.product_correction_ack a WHERE a.tenant_id=tenant_value AND a.correction_id=n.correction_id AND a.delivery_id=n.delivery_id;
  RETURN jsonb_build_object('notice',n.notice,'correction',correction_value,'acknowledgement',ack_value);
END
$get_notice$;

CREATE OR REPLACE FUNCTION ${s}.api_product_ack_correction_v1(tenant_value text,subject_value text,input_value jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $ack_correction$
DECLARE n ${s}.product_correction_notice%ROWTYPE; prior ${s}.product_correction_ack%ROWTYPE; at_value timestamptz; body jsonb; ack_value jsonb;
BEGIN
  PERFORM ${s}.product_guard_v1(tenant_value,subject_value);
  IF NOT ${s}.product_keys_v1(input_value,ARRAY['correctionId','deliveryId','noticeDigest']) OR jsonb_typeof(input_value->'noticeDigest')<>'string' OR COALESCE(input_value->>'noticeDigest','') !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid correction acknowledgement.' USING ERRCODE='22023'; END IF;
  SELECT row.* INTO n FROM ${s}.product_correction_notice row WHERE row.tenant_id=tenant_value AND row.correction_id=input_value->>'correctionId' AND row.delivery_id=input_value->>'deliveryId' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The tenant correction notice does not exist.' USING ERRCODE='P1204'; END IF;
  IF n.recipient_id<>subject_value THEN RAISE EXCEPTION 'A correction notice can only be acknowledged by its recipient.' USING ERRCODE='P1203'; END IF;
  IF n.digest<>input_value->>'noticeDigest' THEN RAISE EXCEPTION 'Acknowledgement must bind the exact correction notice.' USING ERRCODE='P1202'; END IF;
  SELECT a.* INTO prior FROM ${s}.product_correction_ack a WHERE a.tenant_id=tenant_value AND a.correction_id=n.correction_id AND a.delivery_id=n.delivery_id;
  IF FOUND THEN RETURN jsonb_build_object('acknowledgement',prior.acknowledgement,'duplicate',true); END IF;
  at_value:=date_trunc('milliseconds',clock_timestamp());
  IF at_value<(n.notice->>'createdAt')::timestamptz THEN RAISE EXCEPTION 'The acknowledgement clock precedes its exact notice.' USING ERRCODE='P1214'; END IF;
  body:=jsonb_build_object('contract','product.correction-ack.v1','tenantId',tenant_value,'correctionId',n.correction_id,'deliveryId',n.delivery_id,'noticeDigest',n.digest,'correctionDigest',n.notice->>'correctionDigest','recipientId',subject_value,'acknowledgedAt',${s}.product_time_v1(at_value));
  ack_value:=body||jsonb_build_object('digest',${s}.product_hash_v1(body));
  INSERT INTO ${s}.product_correction_ack VALUES(tenant_value,n.correction_id,n.delivery_id,subject_value,ack_value,at_value);
  PERFORM ${s}.api_append_audit_v1(tenant_value,subject_value,'pilot-api','package.correction.ack','corrections/'||n.correction_id||'/deliveries/'||n.delivery_id||'/ack','succeeded',jsonb_build_object('acknowledgementDigest',ack_value->>'digest'),NULL);
  RETURN jsonb_build_object('acknowledgement',ack_value,'duplicate',false);
END
$ack_correction$;
`
}
