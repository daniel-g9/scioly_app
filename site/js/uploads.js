/* Test uploads: teammates submit test files; admins see every upload and mark them converted.
 * Files go to the private "uploads" bucket at <user id>/<upload id>/<file>; metadata goes in the uploads table.
 * tools/uploads.py downloads pending uploads for conversion. */
import { Sync, client } from "./sync.js";

export const MAX_BYTES = 50 * 1024 * 1024;
export const ACCEPT = ".pdf,.docx,.doc,.png,.jpg,.jpeg";
const safeName = n => n.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").slice(-120) || "file";

export async function submitUpload({ event, tournament, year, notes, files }, onProgress) {
  const sb = client(), u = Sync.user;
  if (!sb || !u) throw new Error("Sign in to upload tests.");
  const id = crypto.randomUUID(), meta = [];
  for (const [i, f] of files.entries()) {
    if (f.size > MAX_BYTES) throw new Error(`${f.name} is over 50 MB.`);
    onProgress?.(`Uploading ${i + 1} of ${files.length}: ${f.name}`);
    const path = `${u.id}/${id}/${i + 1}-${safeName(f.name)}`;
    const { error } = await sb.storage.from("uploads").upload(path, f, { contentType: f.type || undefined, upsert: false });
    if (error) throw new Error(`Couldn't upload ${f.name}: ${error.message}`);
    meta.push({ name: f.name, path, size: f.size });
  }
  onProgress?.("Saving…");
  const { error } = await sb.from("uploads").insert({
    id, user_id: u.id, uploader: u.name, event, tournament: tournament || null,
    year: year ? +year : null, notes: notes || null, files: meta,
  });
  if (error) throw new Error("Files uploaded, but saving the details failed: " + error.message);
  return id;
}

/* Your own uploads, or every upload if you're an admin (row-level security decides). */
export async function listUploads({ mine } = {}) {
  let q = client().from("uploads").select("*").order("created_at", { ascending: false }).limit(200);
  if (mine) q = q.eq("user_id", Sync.user.id);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

export async function setUploadStatus(id, status) {
  const { error } = await client().from("uploads").update({ status }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function fileUrl(path) {
  const { data, error } = await client().storage.from("uploads").createSignedUrl(path, 600);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}
