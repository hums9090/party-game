const SUPABASE_URL = "https://voqcbkukuotohgugybvk.supabase.co";
const SUPABASE_KEY = "sb_publishable_0kqjgizOpHAFf6iwMihSMQ_sman4Ewh";

const { createClient } = window.supabase;
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY);

console.log("Supabase client ready:", !!supabaseClient.auth);