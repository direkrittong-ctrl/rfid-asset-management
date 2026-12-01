import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://direkrittong-ctrl.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "กรุณาเข้าสู่ระบบใหม่" }, 401);
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!anonKey || !serviceKey) return json({ error: "ยังไม่ได้ตั้งค่า Supabase Function Secrets" }, 500);

    const token = authHeader.slice(7);
    const authClient = createClient(supabaseUrl, anonKey);
    const { data: { user: caller }, error: authError } = await authClient.auth.getUser(token);
    if (authError || !caller) return json({ error: "เซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่" }, 401);

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: callerProfile, error: profileError } = await admin
      .from("profiles").select("role,is_active").eq("id", caller.id).maybeSingle();
    if (profileError || callerProfile?.role !== "admin" || callerProfile?.is_active !== true) {
      return json({ error: "เฉพาะผู้ดูแลระบบที่เปิดใช้งานเท่านั้นจึงเพิ่มบัญชีได้" }, 403);
    }

    const body = await req.json();
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const full_name = String(body.full_name ?? "").trim();
    const username = String(body.username ?? "").trim();
    const department = String(body.department ?? "").trim();
    const role = body.role === "admin" ? "admin" : "user";
    if (!email || !password || !full_name || !username) return json({ error: "กรุณากรอกข้อมูลที่จำเป็นให้ครบ" }, 400);
    if (password.length < 8) return json({ error: "รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร" }, 400);

    const { data: existing } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
    if (existing) return json({ error: "Username นี้ถูกใช้งานแล้ว" }, 409);

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name, username },
    });
    if (createError || !created.user) return json({ error: createError?.message ?? "สร้างบัญชีไม่สำเร็จ" }, 400);

    const { error: insertError } = await admin.from("profiles").insert({
      id: created.user.id, full_name, username, department, role, is_active: true,
    });
    if (insertError) {
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: "สร้างโปรไฟล์ไม่สำเร็จ: " + insertError.message }, 500);
    }
    return json({ success: true, user_id: created.user.id, email });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "เกิดข้อผิดพลาด" }, 500);
  }
});