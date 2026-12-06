create extension if not exists vector;

create table organizations (
  id serial primary key,
  name text not null unique
);

create table users (
  id serial primary key,
  org_id int references organizations(id),   -- null only for the super admin
  name text not null,
  email text not null unique,
  password_hash text not null,
  role text not null check (role in ('super_admin', 'org_admin', 'manager', 'employee', 'approver'))
);

create table suppliers (
  id serial primary key,
  org_id int not null references organizations(id),
  name text not null,
  email text not null default '',
  phone text not null default '',
  products text[] not null default '{}',
  payment_terms_days int not null default 30,
  on_time_rate numeric(5,2) not null default 80,
  rating numeric(2,1) not null default 3,
  active boolean not null default true
);

create table purchase_requests (
  id serial primary key,
  org_id int not null references organizations(id),
  created_by int not null references users(id),
  title text not null,
  department text not null,
  priority text not null check (priority in ('low', 'medium', 'high')),
  budget numeric(14,2) not null,
  needed_by date not null,
  items jsonb not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'in_review', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create table documents (
  id serial primary key,
  org_id int not null references organizations(id),
  kind text not null check (kind in ('quotation', 'supporting', 'policy', 'contract', 'guideline')),
  title text not null,
  content text not null,
  request_id int references purchase_requests(id),
  terms jsonb,                                 -- structured terms read from a contract, null until extracted
  warnings jsonb not null default '[]',        -- checks that failed on those terms
  created_at timestamptz not null default now()
);

create table chunks (
  id serial primary key,
  org_id int not null references organizations(id),
  document_id int not null references documents(id) on delete cascade,
  content text not null,
  embedding vector(768) not null
);

create table quotations (
  id serial primary key,
  org_id int not null references organizations(id),
  request_id int not null references purchase_requests(id),
  supplier_id int not null references suppliers(id),
  document_id int not null references documents(id),
  data jsonb,                                  -- null until extracted
  total numeric(14,2),
  warnings jsonb not null default '[]'
);

create table workflows (
  id serial primary key,
  org_id int not null references organizations(id),
  request_id int not null unique references purchase_requests(id),
  status text not null default 'queued' check (status in ('queued', 'running', 'waiting_approval', 'completed', 'failed', 'rejected')),
  weights jsonb not null,
  updated_at timestamptz not null default now()
);

create table workflow_steps (
  id serial primary key,
  workflow_id int not null references workflows(id) on delete cascade,
  name text not null,
  position int not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'waiting')),
  output jsonb,
  error text,
  attempts int not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  unique (workflow_id, name)
);

create table approvals (
  id serial primary key,
  org_id int not null references organizations(id),
  request_id int not null references purchase_requests(id),
  user_id int not null references users(id),
  action text not null,
  comment text not null default '',
  created_at timestamptz not null default now()
);

create table purchase_orders (
  id serial primary key,
  org_id int not null references organizations(id),
  request_id int not null references purchase_requests(id),
  supplier_id int not null references suppliers(id),
  total numeric(14,2) not null,
  status text not null check (status in ('draft', 'issued', 'delivered', 'cancelled')),
  snapshot jsonb not null,                     -- quotation, prices, approvals and policy references at the time of the order
  created_at timestamptz not null default now()
);

-- a request can never have two live final orders
create unique index one_final_order on purchase_orders (request_id) where status in ('issued', 'delivered');

create table pending_actions (
  id serial primary key,
  org_id int not null references organizations(id),
  user_id int not null references users(id),
  tool text not null,
  args jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'done'))
);

create table ai_calls (
  id serial primary key,
  org_id int not null references organizations(id),
  purpose text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd numeric(12,6) not null default 0,
  latency_ms int not null,
  ok boolean not null,
  error text,
  -- Where the call happened. Filled for calls made by a workflow step, empty for the rest.
  -- No foreign key: the log must survive a workflow being deleted and must never block a model call.
  request_id int,
  step text,
  attempt int,
  created_at timestamptz not null default now()
);

create index ai_calls_request on ai_calls (org_id, request_id);
