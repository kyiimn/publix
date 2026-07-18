export const getMimeType = (extension: string): string => {
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    svg: 'image/svg+xml',
    eps: 'application/postscript',
    pdf: 'application/pdf',
    ai: 'application/pdf',
  };
  return map[extension.toLowerCase()] ?? 'application/octet-stream';
};
