export const recognitionStepFile = 'viewable.derived.stp';
export const recognitionChecksumFile = 'checksums.sha256';
export const recognitionFolderFiles = [recognitionStepFile, 'manifest.json', 'recognition.json', 'main_profile.json',
  'pmi.json', 'requirements.json', 'diagnostics.txt', recognitionChecksumFile];

export function recognitionFileName(name) {
  const normalized = typeof name === 'string' ? name.toLowerCase() : '';
  return recognitionFolderFiles.includes(normalized) ? normalized : null;
}
