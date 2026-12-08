alter table app.users add column if not exists accepted_at timestamptz;

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'users') then
    execute $q$
      update app.users u set accepted_at = a.last_sign_in_at
      from auth.users a
      where a.id = u.id and u.accepted_at is null and u.invited_at is not null and a.last_sign_in_at is not null
    $q$;
  end if;
end $$;
