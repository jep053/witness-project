


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE OR REPLACE FUNCTION "public"."can_view_profile"("viewer" "uuid", "target" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select case
    when viewer is not null and viewer = target then true
    else (
      select case u.profile_visibility
        when 'public' then true
        when 'private' then false
        when 'followers_only' then
          viewer is not null
          and public.is_accepted_follower(viewer, target)
        else false
      end
      from public.users u
      where u.id = target
    )
  end;
$$;


ALTER FUNCTION "public"."can_view_profile"("viewer" "uuid", "target" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_follow_accepted"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  wants_notif boolean;
begin
  if old.status = 'pending' and new.status = 'accepted' then
    select notify_follow_accepted into wants_notif
    from public.user_settings
    where user_id = new.follower_id;

    if coalesce(wants_notif, true) is false then
      return new;
    end if;

    insert into public.notifications (sender_id, receiver_id, type, post_id)
    values (new.followee_id, new.follower_id, 'follow_accepted', null);
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."handle_follow_accepted"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_candle"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  post_owner uuid;
  wants_notif boolean;
begin
  select user_id into post_owner from public.posts where id = new.post_id;

  -- No notification for lighting your own post's candle.
  if post_owner is null or post_owner = new.user_id then
    return new;
  end if;

  select notify_candle into wants_notif
  from public.user_settings
  where user_id = post_owner;

  if coalesce(wants_notif, true) is false then
    return new;
  end if;

  -- Toggling the same candle off/on repeatedly shouldn't spam the author
  -- with duplicate notifications for the same (sender, post).
  if exists (
    select 1 from public.notifications
    where sender_id = new.user_id
      and receiver_id = post_owner
      and post_id = new.post_id
      and type = 'candle'
  ) then
    return new;
  end if;

  insert into public.notifications (sender_id, receiver_id, type, post_id)
  values (new.user_id, post_owner, 'candle', new.post_id);

  return new;
end;
$$;


ALTER FUNCTION "public"."handle_new_candle"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_comment"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  post_owner uuid;
  wants_notif boolean;
begin
  select user_id into post_owner from public.posts where id = new.post_id;

  if post_owner is null or post_owner = new.user_id then
    return new;
  end if;

  select notify_comment into wants_notif
  from public.user_settings
  where user_id = post_owner;

  if coalesce(wants_notif, true) is false then
    return new;
  end if;

  -- Each comment is distinct content, so no dedup here (unlike candles).
  insert into public.notifications (sender_id, receiver_id, type, post_id)
  values (new.user_id, post_owner, 'comment', new.post_id);

  return new;
end;
$$;


ALTER FUNCTION "public"."handle_new_comment"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_follow_request"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  wants_notif boolean;
begin
  if new.status <> 'pending' then
    return new;
  end if;

  select notify_follow_request into wants_notif
  from public.user_settings
  where user_id = new.followee_id;

  if coalesce(wants_notif, true) is false then
    return new;
  end if;

  insert into public.notifications (sender_id, receiver_id, type, post_id)
  values (new.follower_id, new.followee_id, 'follow_request', null);

  return new;
end;
$$;


ALTER FUNCTION "public"."handle_new_follow_request"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.users (id, username)
  values (
    new.id,
    new.raw_user_meta_data ->> 'username'
  );

  insert into public.user_settings (user_id)
  values (new.id);

  return new;
end;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_accepted_follower"("follower" "uuid", "followee" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1
    from public.follows f
    where f.follower_id = follower
      and f.followee_id = followee
      and f.status = 'accepted'
  );
$$;


ALTER FUNCTION "public"."is_accepted_follower"("follower" "uuid", "followee" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_post"("p_post_id" "uuid", "p_content" "text", "p_tag_ids" "uuid"[], "p_is_hidden" boolean) RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if btrim(coalesce(p_content, '')) = '' then
    raise exception 'content is empty' using errcode = '22023';
  end if;
  if p_is_hidden is null then
    raise exception 'is_hidden is required' using errcode = '22023';
  end if;

  update public.posts
     set content = btrim(p_content),
         is_hidden = p_is_hidden
   where id = p_post_id
     and user_id = auth.uid();

  if not found then
    raise exception 'post not found' using errcode = 'P0002';
  end if;

  delete from public.post_tags
   where post_id = p_post_id
     and tag_id <> all (coalesce(p_tag_ids, '{}'));

  insert into public.post_tags (post_id, tag_id)
  select p_post_id, t.tag_id
  from (select distinct unnest(coalesce(p_tag_ids, '{}')) as tag_id) t
  where not exists (
    select 1 from public.post_tags pt
    where pt.post_id = p_post_id and pt.tag_id = t.tag_id
  );
end;
$$;


ALTER FUNCTION "public"."update_post"("p_post_id" "uuid", "p_content" "text", "p_tag_ids" "uuid"[], "p_is_hidden" boolean) OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."candle_lights" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "post_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."candle_lights" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "post_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "content" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."comments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."follows" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "follower_id" "uuid" NOT NULL,
    "followee_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "accepted_at" timestamp with time zone,
    CONSTRAINT "follows_check" CHECK (("follower_id" <> "followee_id")),
    CONSTRAINT "follows_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'accepted'::"text"])))
);


ALTER TABLE "public"."follows" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."goals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "status" "text" NOT NULL,
    "cadence_type" "text",
    "cadence_config" "jsonb",
    "streak_count" integer DEFAULT 0 NOT NULL,
    "last_recorded_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "goals_active_needs_cadence" CHECK ((("status" <> 'active'::"text") OR ("cadence_type" IS NOT NULL))),
    CONSTRAINT "goals_cadence_consistent" CHECK (((("cadence_type" IS NULL) AND ("cadence_config" IS NULL)) OR (("cadence_type" IS NOT NULL) AND COALESCE((("cadence_config" ->> 'type'::"text") = "cadence_type"), false)))),
    CONSTRAINT "goals_cadence_type_check" CHECK (("cadence_type" = ANY (ARRAY['daily'::"text", 'weekly_count'::"text"]))),
    CONSTRAINT "goals_status_check" CHECK (("status" = ANY (ARRAY['planned'::"text", 'active'::"text", 'archived'::"text"])))
);


ALTER TABLE "public"."goals" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "sender_id" "uuid" NOT NULL,
    "receiver_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "post_id" "uuid",
    "is_read" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "notifications_type_check" CHECK (("type" = ANY (ARRAY['candle'::"text", 'comment'::"text", 'follow_request'::"text", 'follow_accepted'::"text"])))
);


ALTER TABLE "public"."notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."post_goals" (
    "post_id" "uuid" NOT NULL,
    "goal_id" "uuid" NOT NULL
);


ALTER TABLE "public"."post_goals" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."post_tags" (
    "post_id" "uuid" NOT NULL,
    "tag_id" "uuid" NOT NULL
);


ALTER TABLE "public"."post_tags" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."posts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "content" "text" NOT NULL,
    "is_hidden" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."posts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tags" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL
);


ALTER TABLE "public"."tags" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_settings" (
    "user_id" "uuid" NOT NULL,
    "notify_candle" boolean DEFAULT true NOT NULL,
    "notify_comment" boolean DEFAULT true NOT NULL,
    "notify_follow_request" boolean DEFAULT true NOT NULL,
    "notify_follow_accepted" boolean DEFAULT true NOT NULL,
    "language" "text" DEFAULT 'en'::"text" NOT NULL,
    "timezone" "text" DEFAULT 'UTC'::"text" NOT NULL,
    CONSTRAINT "user_settings_timezone_len" CHECK (("char_length"("timezone") <= 64))
);
ALTER TABLE ONLY "public"."user_settings" ALTER COLUMN "timezone" SET (pg_attver=14461960280);


ALTER TABLE "public"."user_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."users" (
    "id" "uuid" NOT NULL,
    "username" "text" NOT NULL,
    "display_name" "text",
    "bio" "text",
    "avatar_url" "text",
    "profile_visibility" "text" DEFAULT 'public'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "users_profile_visibility_check" CHECK (("profile_visibility" = ANY (ARRAY['public'::"text", 'followers_only'::"text", 'private'::"text"])))
);


ALTER TABLE "public"."users" OWNER TO "postgres";


ALTER TABLE ONLY "public"."candle_lights"
    ADD CONSTRAINT "candle_lights_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."candle_lights"
    ADD CONSTRAINT "candle_lights_post_id_user_id_key" UNIQUE ("post_id", "user_id");



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."follows"
    ADD CONSTRAINT "follows_follower_id_followee_id_key" UNIQUE ("follower_id", "followee_id");



ALTER TABLE ONLY "public"."follows"
    ADD CONSTRAINT "follows_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."post_goals"
    ADD CONSTRAINT "post_goals_pkey" PRIMARY KEY ("post_id", "goal_id");



ALTER TABLE ONLY "public"."post_tags"
    ADD CONSTRAINT "post_tags_pkey" PRIMARY KEY ("post_id", "tag_id");



ALTER TABLE ONLY "public"."posts"
    ADD CONSTRAINT "posts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tags"
    ADD CONSTRAINT "tags_name_key" UNIQUE ("name");



ALTER TABLE ONLY "public"."tags"
    ADD CONSTRAINT "tags_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_settings"
    ADD CONSTRAINT "user_settings_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_username_key" UNIQUE ("username");



CREATE INDEX "idx_comments_post_id" ON "public"."comments" USING "btree" ("post_id");



CREATE INDEX "idx_follows_followee" ON "public"."follows" USING "btree" ("followee_id");



CREATE INDEX "idx_follows_follower" ON "public"."follows" USING "btree" ("follower_id");



CREATE INDEX "idx_goals_user_id" ON "public"."goals" USING "btree" ("user_id");



CREATE INDEX "idx_notifications_receiver" ON "public"."notifications" USING "btree" ("receiver_id", "is_read");



CREATE INDEX "idx_post_goals_goal_id" ON "public"."post_goals" USING "btree" ("goal_id");



CREATE INDEX "idx_post_tags_tag_id" ON "public"."post_tags" USING "btree" ("tag_id");



CREATE INDEX "idx_posts_created_at" ON "public"."posts" USING "btree" ("created_at" DESC);



CREATE INDEX "idx_posts_user_id" ON "public"."posts" USING "btree" ("user_id");



CREATE UNIQUE INDEX "tags_name_lower_key" ON "public"."tags" USING "btree" ("lower"("name"));



CREATE OR REPLACE TRIGGER "on_candle_light_created" AFTER INSERT ON "public"."candle_lights" FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_candle"();



CREATE OR REPLACE TRIGGER "on_comment_created" AFTER INSERT ON "public"."comments" FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_comment"();



CREATE OR REPLACE TRIGGER "on_follow_accepted" AFTER UPDATE ON "public"."follows" FOR EACH ROW EXECUTE FUNCTION "public"."handle_follow_accepted"();



CREATE OR REPLACE TRIGGER "on_follow_request_created" AFTER INSERT ON "public"."follows" FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_follow_request"();



ALTER TABLE ONLY "public"."candle_lights"
    ADD CONSTRAINT "candle_lights_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."candle_lights"
    ADD CONSTRAINT "candle_lights_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."comments"
    ADD CONSTRAINT "comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."follows"
    ADD CONSTRAINT "follows_followee_id_fkey" FOREIGN KEY ("followee_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."follows"
    ADD CONSTRAINT "follows_follower_id_fkey" FOREIGN KEY ("follower_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_receiver_id_fkey" FOREIGN KEY ("receiver_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."post_goals"
    ADD CONSTRAINT "post_goals_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "public"."goals"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."post_goals"
    ADD CONSTRAINT "post_goals_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."post_tags"
    ADD CONSTRAINT "post_tags_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."post_tags"
    ADD CONSTRAINT "post_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."posts"
    ADD CONSTRAINT "posts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_settings"
    ADD CONSTRAINT "user_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



CREATE POLICY "Authors manage their post goals" ON "public"."post_goals" USING ((EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE (("p"."id" = "post_goals"."post_id") AND ("p"."user_id" = "auth"."uid"()))))) WITH CHECK (((EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE (("p"."id" = "post_goals"."post_id") AND ("p"."user_id" = "auth"."uid"())))) AND (EXISTS ( SELECT 1
   FROM "public"."goals" "g"
  WHERE (("g"."id" = "post_goals"."goal_id") AND ("g"."user_id" = "auth"."uid"()) AND ("g"."status" = 'active'::"text"))))));



CREATE POLICY "Authors manage their post tags" ON "public"."post_tags" USING ((EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE (("p"."id" = "post_tags"."post_id") AND ("p"."user_id" = "auth"."uid"()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE (("p"."id" = "post_tags"."post_id") AND ("p"."user_id" = "auth"."uid"())))));



CREATE POLICY "Candles follow their post" ON "public"."candle_lights" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE ("p"."id" = "candle_lights"."post_id"))));



CREATE POLICY "Comment author or post author deletes" ON "public"."comments" FOR DELETE USING ((("auth"."uid"() = "user_id") OR (EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE (("p"."id" = "comments"."post_id") AND ("p"."user_id" = "auth"."uid"()))))));



CREATE POLICY "Comments follow their post" ON "public"."comments" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE ("p"."id" = "comments"."post_id"))));



CREATE POLICY "Either side removes a follow" ON "public"."follows" FOR DELETE USING ((("auth"."uid"() = "follower_id") OR ("auth"."uid"() = "followee_id")));



CREATE POLICY "Followees respond to requests" ON "public"."follows" FOR UPDATE USING (("auth"."uid"() = "followee_id")) WITH CHECK (("auth"."uid"() = "followee_id"));



CREATE POLICY "Goals follow profile visibility" ON "public"."goals" FOR SELECT USING ("public"."can_view_profile"("auth"."uid"(), "user_id"));



CREATE POLICY "Post goals follow their post" ON "public"."post_goals" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE ("p"."id" = "post_goals"."post_id"))));



CREATE POLICY "Post tags follow their post" ON "public"."post_tags" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE ("p"."id" = "post_tags"."post_id"))));



CREATE POLICY "Posts follow profile visibility" ON "public"."posts" FOR SELECT USING (("public"."can_view_profile"("auth"."uid"(), "user_id") AND (("is_hidden" = false) OR ("auth"."uid"() = "user_id"))));



CREATE POLICY "Profiles are readable by everyone" ON "public"."users" FOR SELECT USING (true);



CREATE POLICY "Signed-in users create tags" ON "public"."tags" FOR INSERT WITH CHECK (("auth"."uid"() IS NOT NULL));



CREATE POLICY "Tags are readable by everyone" ON "public"."tags" FOR SELECT USING (true);



CREATE POLICY "Users comment on visible posts" ON "public"."comments" FOR INSERT WITH CHECK ((("auth"."uid"() = "user_id") AND (EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE ("p"."id" = "comments"."post_id")))));



CREATE POLICY "Users create their own follow requests" ON "public"."follows" FOR INSERT WITH CHECK (("auth"."uid"() = "follower_id"));



CREATE POLICY "Users delete their own notifications" ON "public"."notifications" FOR DELETE USING (("auth"."uid"() = "receiver_id"));



CREATE POLICY "Users delete their own posts" ON "public"."posts" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users edit their own comments" ON "public"."comments" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users light candles on visible posts" ON "public"."candle_lights" FOR INSERT WITH CHECK ((("auth"."uid"() = "user_id") AND (EXISTS ( SELECT 1
   FROM "public"."posts" "p"
  WHERE ("p"."id" = "candle_lights"."post_id")))));



CREATE POLICY "Users manage their own goals" ON "public"."goals" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users mark their notifications read" ON "public"."notifications" FOR UPDATE USING (("auth"."uid"() = "receiver_id")) WITH CHECK (("auth"."uid"() = "receiver_id"));



CREATE POLICY "Users read their own notifications" ON "public"."notifications" FOR SELECT USING (("auth"."uid"() = "receiver_id"));



CREATE POLICY "Users read their own settings" ON "public"."user_settings" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users remove their own candles" ON "public"."candle_lights" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users see follows they are part of" ON "public"."follows" FOR SELECT USING ((("auth"."uid"() = "follower_id") OR ("auth"."uid"() = "followee_id")));



CREATE POLICY "Users update their own posts" ON "public"."posts" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users update their own profile" ON "public"."users" FOR UPDATE USING (("auth"."uid"() = "id")) WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "Users update their own settings" ON "public"."user_settings" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Users write their own posts" ON "public"."posts" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."candle_lights" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."follows" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."goals" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."post_goals" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."post_tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."posts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."users" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



GRANT ALL ON FUNCTION "public"."can_view_profile"("viewer" "uuid", "target" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."can_view_profile"("viewer" "uuid", "target" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_view_profile"("viewer" "uuid", "target" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_follow_accepted"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_follow_accepted"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_follow_accepted"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_candle"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_candle"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_candle"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_comment"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_comment"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_comment"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_follow_request"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_follow_request"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_follow_request"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_accepted_follower"("follower" "uuid", "followee" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_accepted_follower"("follower" "uuid", "followee" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_accepted_follower"("follower" "uuid", "followee" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_post"("p_post_id" "uuid", "p_content" "text", "p_tag_ids" "uuid"[], "p_is_hidden" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_post"("p_post_id" "uuid", "p_content" "text", "p_tag_ids" "uuid"[], "p_is_hidden" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_post"("p_post_id" "uuid", "p_content" "text", "p_tag_ids" "uuid"[], "p_is_hidden" boolean) TO "service_role";



GRANT ALL ON TABLE "public"."candle_lights" TO "anon";
GRANT ALL ON TABLE "public"."candle_lights" TO "authenticated";
GRANT ALL ON TABLE "public"."candle_lights" TO "service_role";



GRANT ALL ON TABLE "public"."comments" TO "anon";
GRANT ALL ON TABLE "public"."comments" TO "authenticated";
GRANT ALL ON TABLE "public"."comments" TO "service_role";



GRANT ALL ON TABLE "public"."follows" TO "anon";
GRANT ALL ON TABLE "public"."follows" TO "authenticated";
GRANT ALL ON TABLE "public"."follows" TO "service_role";



GRANT ALL ON TABLE "public"."goals" TO "anon";
GRANT ALL ON TABLE "public"."goals" TO "authenticated";
GRANT ALL ON TABLE "public"."goals" TO "service_role";



GRANT ALL ON TABLE "public"."notifications" TO "anon";
GRANT ALL ON TABLE "public"."notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."notifications" TO "service_role";



GRANT ALL ON TABLE "public"."post_goals" TO "anon";
GRANT ALL ON TABLE "public"."post_goals" TO "authenticated";
GRANT ALL ON TABLE "public"."post_goals" TO "service_role";



GRANT ALL ON TABLE "public"."post_tags" TO "anon";
GRANT ALL ON TABLE "public"."post_tags" TO "authenticated";
GRANT ALL ON TABLE "public"."post_tags" TO "service_role";



GRANT ALL ON TABLE "public"."posts" TO "anon";
GRANT ALL ON TABLE "public"."posts" TO "authenticated";
GRANT ALL ON TABLE "public"."posts" TO "service_role";



GRANT ALL ON TABLE "public"."tags" TO "anon";
GRANT ALL ON TABLE "public"."tags" TO "authenticated";
GRANT ALL ON TABLE "public"."tags" TO "service_role";



GRANT ALL ON TABLE "public"."user_settings" TO "anon";
GRANT ALL ON TABLE "public"."user_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."user_settings" TO "service_role";



GRANT ALL ON TABLE "public"."users" TO "anon";
GRANT ALL ON TABLE "public"."users" TO "authenticated";
GRANT ALL ON TABLE "public"."users" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







