-- ---------------------------------------------------------------------------
-- Task attachments. Files are encrypted in the browser before upload, so this
-- private bucket only ever holds ciphertext. Names and types live inside the
-- task's encrypted `details`. Objects are stored as <todo id>/<attachment id>.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
-- 10 MB plus the encryption overhead.
values ('attachments', 'attachments', false, 10486784)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- Whoever may work on the task: creator, assignee, or the owner of the
-- creator's organization.
create or replace function public.can_access_task_files(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
        from public.todos t
        where t.id::text = split_part(object_name, '/', 1)
          and (
              t.user_id = auth.uid()
              or t.assignee_id = auth.uid()
              or exists (
                  select 1
                  from public.profiles p
                  join public.organizations o on o.id = p.organization_id
                  where p.id = t.user_id and o.owner_id = auth.uid()
              )
          )
    );
$$;

drop policy if exists "task files are readable by task members" on storage.objects;
create policy "task files are readable by task members"
    on storage.objects for select to authenticated
    using (bucket_id = 'attachments' and public.can_access_task_files(name));

drop policy if exists "task files are uploadable by task members" on storage.objects;
create policy "task files are uploadable by task members"
    on storage.objects for insert to authenticated
    with check (bucket_id = 'attachments' and public.can_access_task_files(name));

drop policy if exists "task files are removable by task members" on storage.objects;
create policy "task files are removable by task members"
    on storage.objects for delete to authenticated
    using (bucket_id = 'attachments' and public.can_access_task_files(name));
