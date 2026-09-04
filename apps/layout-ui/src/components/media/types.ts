import type { ImageResponse, AdResponse } from '@paper-gen/dto';

export type MediaType = 'image' | 'ad';

export type MediaItem = {
  uid: string;
  title: string;
  page: number;
  editionName: string;
  typeLabel: string;
  extension: string;
  updatedAt: string;
};

export type MediaFormData = {
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string;
  page: number;
  baseCode: number;
  title: string;
  description: string;
  isFixed: boolean;
  imageType?: 'CUT' | 'IMAGE' | 'GRAPHIC';
};

export const IMAGE_TYPE_OPTIONS: { value: 'CUT' | 'IMAGE' | 'GRAPHIC'; label: string }[] = [
  { value: 'CUT', label: '컷' },
  { value: 'IMAGE', label: '이미지' },
  { value: 'GRAPHIC', label: '그래픽' },
];

export const imageToMediaItem = (image: ImageResponse): MediaItem => ({
  uid: image.uid,
  title: image.title,
  page: image.page,
  editionName: image.editionName,
  typeLabel: image.imageType,
  extension: image.extension,
  updatedAt: image.updatedAt,
});

export const adToMediaItem = (ad: AdResponse): MediaItem => ({
  uid: ad.uid,
  title: ad.title,
  page: ad.page,
  editionName: ad.editionName,
  typeLabel: ad.adRegionName,
  extension: ad.extension,
  updatedAt: ad.updatedAt,
});
