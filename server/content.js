
import crypto from "node:crypto";
import fs from "node:fs";
import { HttpError } from "./errors.js";
import { supabase } from "./supabase.js";

// The sections the owner can edit.
export const COLLECTIONS = {
  skillGroups: {
    label: "skill group",
    required: ["title"],
    fields: { title: "string", items: "list" },
  },
  projects: {
    label: "project",
    required: ["title"],
    fields: {
      title: "string",
      description: "text",
      technologies: "list",
      image: "url",
      githubUrl: "url",
      liveUrl: "url",
      status: "string",
      featured: "bool",
      published: "bool",
    },
  },
  education: {
    label: "education entry",
    required: ["degree"],
    fields: {
      degree: "string",
      institution: "string",
      period: "string",
      details: "text",
    },
  },
  certifications: {
    label: "certification",
    required: ["title"],
    fields: { title: "string", issuer: "string" },
  },
  achievements: {
    label: "achievement",
    required: ["title"],
    fields: { title: "string", description: "text" },
  },
};

const PROFILE_FIELDS = {
  name: "string",
  tagline: "string",
  motto: "string",
  headlineFirst: "string",
  headlineSecond: "string",
  intro: "text",
  about: "paragraphs",
  location: "string",
  email: "string",
  phone: "string",
  linkedin: "url",
  github: "url",
  resumeUrl: "url",
  photoUrl: "url",
  heroIcons: "list",
};

const MESSAGE_FIELDS = {
  name: "string",
  email: "string",
  phone: "string",
  message: "text",
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MAX_LENGTH = {
  string: 200,
  text: 2000,
  url: 300,
};

const REQUIRED_LABELS = {
  name: "Name",
  title: "Title",
  degree: "Degree",
  email: "Email",
  phone: "Mobile number",
  message: "Message",
};

const isPlainObject = (value) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value);

function cleanValue(type, value, key) {
  if (type === "bool") {
    return value === undefined ? undefined : Boolean(value);
  }

  if (type === "list") {
    const parts = Array.isArray(value)
      ? value
      : String(value ?? "").split(",");

    return parts
      .map((part) => String(part).trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 40);
  }

  if (type === "paragraphs") {
    const parts = Array.isArray(value)
      ? value
      : String(value ?? "").split(/\n\s*\n/);

    return parts
      .map((part) => String(part).trim().slice(0, MAX_LENGTH.text))
      .filter(Boolean)
      .slice(0, 20);
  }

  const text = String(value ?? "").trim();

  if (
    type === "url" &&
    text &&
    (text.startsWith("//") || !/^(https?:\/\/|\/)/.test(text))
  ) {
    throw new HttpError(
      400,
      `Links must start with https:// (problem in ${key}).`
    );
  }

  return text.slice(0, MAX_LENGTH[type] ?? 200);
}

// Cleans input and checks required fields.
export function sanitize(fields, input, required = []) {
  const source = isPlainObject(input) ? input : {};
  const output = {};

  for (const [key, type] of Object.entries(fields)) {
    const value = cleanValue(type, source[key], key);

    if (value !== undefined) {
      output[key] = value;
    }
  }

  for (const key of required) {
    if (!output[key]) {
      throw new HttpError(
        400,
        `${REQUIRED_LABELS[key] ?? key} is required.`
      );
    }
  }

  return output;
}

function checkSupabaseError(error) {
  if (error) {
    throw error;
  }
}

function schemaFor(collection) {
  const schema = COLLECTIONS[collection];

  if (!schema) {
    throw new HttpError(404, "Unknown section.");
  }

  return schema;
}

function toItem(row) {
  return {
    id: row.id,
    published: row.published,
    ...row.data,
  };
}

export function createContentStore(seedPath) {

  async function readProfile() {
    const { data, error } = await supabase
      .from("settings")
      .select("value")
      .eq("key", "profile")
      .maybeSingle();

    checkSupabaseError(error);

    if (!data) {
      throw new Error("Portfolio profile has not been initialized.");
    }

    return data.value;
  }

  // Seeds profile and collections without overwriting existing data.
  async function seedIfEmpty() {
    const seed = JSON.parse(fs.readFileSync(seedPath, "utf8"));

    const { data: existingProfile, error: profileError } =
      await supabase
        .from("settings")
        .select("key")
        .eq("key", "profile")
        .maybeSingle();

    checkSupabaseError(profileError);

    if (!existingProfile) {
      const profile = sanitize(
        PROFILE_FIELDS,
        seed.profile,
        ["name"]
      );

      const { error } = await supabase
        .from("settings")
        .insert({
          key: "profile",
          value: profile,
        });

      checkSupabaseError(error);
    }

    for (const collection of Object.keys(COLLECTIONS)) {
      const { count, error: countError } = await supabase
        .from("items")
        .select("id", { count: "exact", head: true })
        .eq("collection", collection);

      checkSupabaseError(countError);

      if (count > 0) {
        continue;
      }

      const rows = (seed[collection] ?? []).map((entry, index) => {
        const { id, published, ...rest } = entry;

        return {
          collection,
          id: id ?? crypto.randomUUID(),
          position: index,
          published: published !== false,
          data: sanitize(COLLECTIONS[collection].fields, rest),
        };
      });

      if (rows.length > 0) {
        const { error } = await supabase
          .from("items")
          .insert(rows);

        checkSupabaseError(error);
      }
    }

    console.log("Supabase portfolio seed check completed.");
  }

  // Visitors see published items; the owner can see hidden items too.
  async function getContent({ includeHidden = false } = {}) {
    async function read(collection) {
      let query = supabase
        .from("items")
        .select("*")
        .eq("collection", collection)
        .order("position", { ascending: true })
        .order("created_at", { ascending: true });

      if (!includeHidden) {
        query = query.eq("published", true);
      }

      const { data, error } = await query;

      checkSupabaseError(error);

      return (data ?? []).map(toItem);
    }

    const [
      profile,
      skillGroups,
      projects,
      education,
      certifications,
      achievements,
    ] = await Promise.all([
      readProfile(),
      read("skillGroups"),
      read("projects"),
      read("education"),
      read("certifications"),
      read("achievements"),
    ]);

    return {
      profile,
      skillGroups,
      projects,
      education,
      certifications,
      achievements,
    };
  }

  async function updateProfile(input) {
    const previous = await readProfile();

    const profile = sanitize(
      PROFILE_FIELDS,
      {
        ...previous,
        ...(isPlainObject(input) ? input : {}),
      },
      ["name"]
    );

    if (profile.email && !EMAIL_PATTERN.test(profile.email)) {
      throw new HttpError(400, "Enter a valid email address.");
    }

    const { error } = await supabase
      .from("settings")
      .upsert(
        {
          key: "profile",
          value: profile,
        },
        { onConflict: "key" }
      );

    checkSupabaseError(error);

    return profile;
  }

  async function createItem(collection, input) {
    const schema = schemaFor(collection);
    const data = sanitize(schema.fields, input, schema.required);

    const published = data.published !== false;
    const { published: ignored, ...rest } = data;

    const { count, error: countError } = await supabase
      .from("items")
      .select("id", { count: "exact", head: true })
      .eq("collection", collection);

    checkSupabaseError(countError);

    const row = {
      collection,
      id: crypto.randomUUID(),
      position: count ?? 0,
      published,
      data: rest,
    };

    const { data: inserted, error } = await supabase
      .from("items")
      .insert(row)
      .select("*")
      .single();

    checkSupabaseError(error);

    return toItem(inserted);
  }

  async function updateItem(collection, id, input) {
    const schema = schemaFor(collection);

    const { data: existing, error: findError } = await supabase
      .from("items")
      .select("*")
      .eq("collection", collection)
      .eq("id", id)
      .maybeSingle();

    checkSupabaseError(findError);

    if (!existing) {
      throw new HttpError(404, "That item no longer exists.");
    }

    const merged = {
      ...toItem(existing),
      ...(isPlainObject(input) ? input : {}),
    };

    const data = sanitize(schema.fields, merged, schema.required);
    const published = merged.published !== false;
    const { published: ignored, ...rest } = data;

    const { data: updated, error } = await supabase
      .from("items")
      .update({
        published,
        data: rest,
      })
      .eq("collection", collection)
      .eq("id", id)
      .select("*")
      .single();

    checkSupabaseError(error);

    return toItem(updated);
  }

  async function deleteItem(collection, id) {
    schemaFor(collection);

    const { data, error } = await supabase
      .from("items")
      .delete()
      .eq("collection", collection)
      .eq("id", id)
      .select("id")
      .maybeSingle();

    checkSupabaseError(error);

    if (!data) {
      throw new HttpError(404, "That item no longer exists.");
    }
  }

  // Saves the new order of a collection.
  async function reorder(collection, ids) {
    schemaFor(collection);

    if (
      !Array.isArray(ids) ||
      ids.some((id) => typeof id !== "string")
    ) {
      throw new HttpError(400, "The new order isn't valid.");
    }

    for (const [index, id] of ids.entries()) {
      const { error } = await supabase
        .from("items")
        .update({ position: index })
        .eq("collection", collection)
        .eq("id", id);

      checkSupabaseError(error);
    }
  }

  // Saves visitor contact messages, including their mobile number.
  async function createMessage(input) {
    const data = sanitize(
      MESSAGE_FIELDS,
      input,
      ["name", "email", "phone", "message"]
    );

    if (!EMAIL_PATTERN.test(data.email)) {
      throw new HttpError(400, "Enter a valid email address.");
    }

    const phoneDigits = data.phone.replace(/\D/g, "");

    if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      throw new HttpError(400, "Enter a valid mobile number.");
    }

    if (data.message.length < 10) {
      throw new HttpError(
        400,
        "Your message needs at least 10 characters."
      );
    }

    const { error } = await supabase
      .from("items")
      .insert({
        collection: "messages",
        id: crypto.randomUUID(),
        position: 0,
        published: true,
        data,
      });

    checkSupabaseError(error);
  }

  async function listMessages() {
    const { data, error } = await supabase
      .from("items")
      .select("*")
      .eq("collection", "messages")
      .order("created_at", { ascending: false });

    checkSupabaseError(error);

    return (data ?? []).map((row) => ({
      id: row.id,
      ...row.data,
      receivedAt: row.created_at,
    }));
  }

  async function deleteMessage(id) {
    const { data, error } = await supabase
      .from("items")
      .delete()
      .eq("collection", "messages")
      .eq("id", id)
      .select("id")
      .maybeSingle();

    checkSupabaseError(error);

    if (!data) {
      throw new HttpError(404, "That message no longer exists.");
    }
  }

  return {
    seedIfEmpty,
    getContent,
    updateProfile,
    createItem,
    updateItem,
    deleteItem,
    reorder,
    createMessage,
    listMessages,
    deleteMessage,
  };
}
