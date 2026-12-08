export function aiProcessingMessage(processing) {
  if (processing?.status === 'queued') return 'AI processing has been queued.';
  if (processing?.status === 'queue-failed' || processing?.status === 'not-queued') {
    return processing.message || 'AI processing could not be queued. Try again in Metadata.';
  }
  return '';
}
