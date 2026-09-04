export type ImageFormData = {
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string;
  page: number;
  baseCode: number;
  title: string;
  description: string;
  imageType: 'CUT' | 'IMAGE' | 'GRAPHIC';
  isFixed: boolean;
  skipPathExtraction: boolean;
};
