import {configuredObjectUrl, objectPutHeaders, resolveUploadBucket} from "./access-api.js";
import {stableJson} from "./engagement-domain.js";
import {normalizeOriginalUploadMetadata} from './original-upload-metadata.js';
export {normalizeOriginalUploadMetadata} from './original-upload-metadata.js';

// App-owned protocol adapter. Retained original state comes only from the server's receipt.
export async function uploadOriginal({apiClient, file, projectId, configurationRevision, attempts, metadata, metadataProfile,
  fetchImpl = globalThis.fetch, cryptoImpl = globalThis.crypto, registrationId: suppliedRegistrationId, signal}) {
  const originalMetadata = normalizeOriginalUploadMetadata(metadata,{profile:metadataProfile});
  const checkMetadata = artifact => {
    if (originalMetadata !== null && stableJson(artifact?.original_metadata) !== stableJson(originalMetadata)) throw new Error("The retained original metadata differs from this reviewed intake.");
    return artifact;
  };
  if (!file?.size || file.size > 25 * 1024 * 1024) throw new Error("Choose a document up to 25 MB.");
  const types={pdf:"application/pdf",txt:"text/plain",csv:"text/csv",html:"text/html",htm:"text/html",json:"application/json",docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"};
  const contentType = file.type || types[file.name?.split('.').at(-1)?.toLowerCase()] || "application/octet-stream";
  const bytes = await file.arrayBuffer();
  const sha256 = Array.from(new Uint8Array(await cryptoImpl.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
  const descriptor = JSON.stringify([projectId, configurationRevision, file.name, contentType, file.size, sha256, ...(originalMetadata === null ? [] : [originalMetadata])]);
  const registrationId = suppliedRegistrationId || attempts.get(descriptor) || `upload_${cryptoImpl.randomUUID()}`;
  attempts.set(descriptor, registrationId);
  const {artifact} = await apiClient.createArtifact({project_id: projectId, configuration_revision: configurationRevision,
    registration_id: registrationId, filename: file.name, content_type: contentType, sha256, size_bytes: file.size,
    ...(originalMetadata === null ? {} : {original_metadata: originalMetadata})},{signal});
  checkMetadata(artifact);
  if (artifact.content_state === "ready") { attempts.delete(descriptor); return artifact; }
  const target = await apiClient.request("/api/uploads/presign", {method: "POST", body: {artifact_id: artifact.artifact_id, configuration_revision: artifact.revision},signal});
  const bucket = await resolveUploadBucket(apiClient, target, {projectId, accountId: artifact.account_id, configurationRevision});
  let uploadError;
  try {
    const response = await fetchImpl(configuredObjectUrl(target.put_url, {bucket, key: target.key}), {method: "PUT", credentials: "omit", redirect: "error", ...(signal ? {signal} : {}),
      headers: objectPutHeaders(target.put_headers, contentType), body: file});
    if (!response.ok && response.status !== 412) uploadError = new Error(`Private document upload failed (${response.status}).`);
  } catch (error) { uploadError = error; }
  try {
    const result = await apiClient.finalizeArtifact(artifact.artifact_id, {registration_id: registrationId, expected_revision: artifact.revision},{signal});
    checkMetadata(result.artifact); attempts.delete(descriptor); return result.artifact;
  } catch (error) { throw new Error(uploadError ? `${uploadError.message} Original remains pending: ${error.message}` : error.message); }
}
