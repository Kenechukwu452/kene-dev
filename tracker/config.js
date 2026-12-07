// Supabase connection for the tracker. Fill in both values from the Supabase dashboard
// (Project Settings -> API / API Keys): the Project URL and the anon / publishable key.
// The anon key is meant to be public; the tables are protected by row-level security (schema.sql).
// NEVER paste the service_role / secret key here: this file is served publicly.
export const SUPABASE_URL = "";   // e.g. "https://abcdefghijklmnop.supabase.co"
export const SUPABASE_KEY = "";   // anon or sb_publishable_... key
