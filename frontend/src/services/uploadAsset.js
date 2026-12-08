import { assetService } from './assetService';

// Uploads one file with the metadata typed on the upload form. Sending the metadata with the file means the
// asset is created with it, so no second save bumps the revision and the AI result for the upload stays current.
export function uploadWithMetadata(file, options, initialMetadata, onUploadProgress) {
  const metadata = Object.keys(initialMetadata).length ? { metadata: initialMetadata } : {};
  return assetService.upload(file, onUploadProgress, { ...options, ...metadata });
}
