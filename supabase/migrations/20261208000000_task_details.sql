-- ---------------------------------------------------------------------------
-- Standard task fields: due date, priority, explicit board status, and an
-- end-to-end encrypted "details" blob (description, checklist, labels).
-- The server only ever sees ciphertext in `details`.
-- ---------------------------------------------------------------------------
alter table public.todos
    add column if not exists due_date date,
    add column if not exists priority smallint check (priority between 1 and 4),
    add column if not exists status text check (status in ('todo', 'in_progress')),
    add column if not exists details text check (char_length(details) <= 40000);

create index if not exists todos_due_date on public.todos (due_date);
