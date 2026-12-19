// Deploy with --no-verify-jwt. The function verifies the user and CORE admin role itself.
import { createClient } from "npm:@supabase/supabase-js@2.100.0";
import { createUniversityAdminHandler } from "./handler.mjs";

Deno.serve(createUniversityAdminHandler({ createClient, getEnv: (name: string) => Deno.env.get(name) }));
