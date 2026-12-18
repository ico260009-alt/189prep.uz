select 'fn' k, p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' n, md5(p.prosrc) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
union all select 'pol', tablename||'.'||policyname, md5(coalesce(qual,'')||'|'||coalesce(with_check,'')||'|'||cmd||'|'||array_to_string(roles,',')) from pg_policies where schemaname='public'
union all select 'col', table_name||'.'||column_name, md5(data_type||'|'||is_nullable||'|'||coalesce(column_default,'')) from information_schema.columns where table_schema='public'
union all select 'con', conrelid::regclass::text||'.'||conname, md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace='public'::regnamespace
order by 1,2
