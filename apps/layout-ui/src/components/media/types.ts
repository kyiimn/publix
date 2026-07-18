import type { ImageResponse, AdResponse } from '@paper-gen/dto';

export type MediaType = 'image' | 'ad';

export type MediaItem = {
  uid: string;
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string | null;
  regionName: string | null;
  page: number;
  baseCode: number;
  title: string;
  description: string | null;
  width: number;
  height: number;
  resolution: number;
  colorType: 'CMYK' | 'GRAY' | 'RGB';
  extension: string;
  fileSize: number;
  version: number;
  isFixed: boolean;
  isLock: boolean;
  lockUserUid: string | null;
  editionName: string;
  sectionName: string;
  typeLabel: string;
  createdUserName: string | null;
  updatedUserName: string | null;
  createdAt: string;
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

export type MediaSelectOption = {
  uid: string;
  name: string;
};

export const imageToMediaItem = (image: ImageResponse): MediaItem => ({
  uid: image.uid,
  pubDate: image.pubDate,
  editionUid: image.editionUid,
  sectionUid: image.sectionUid,
  regionUid: image.regionUid,
  regionName: image.regionUid ? null : null,
  page: image.page,
  baseCode: image.baseCode,
  title: image.title,
  description: image.description,
  width: image.width,
  height: image.height,
  resolution: image.resolution,
  colorType: image.colorType,
  extension: image.extension,
  fileSize: image.fileSize,
  version: image.version,
  isFixed: image.isFixed,
  isLock: image.isLock,
  lockUserUid: image.lockUserUid,
  editionName: image.editionName,
  sectionName: image.sectionName,
  typeLabel: image.imageType,
  createdUserName: image.createdUserName,
  updatedUserName: image.updatedUserName,
  createdAt: image.createdAt,
  updatedAt: image.updatedAt,
});

export const adToMediaItem = (ad: AdResponse): MediaItem => ({
  uid: ad.uid,
  pubDate: ad.pubDate,
  editionUid: ad.editionUid,
  sectionUid: ad.sectionUid,
  regionUid: ad.adRegionUid,
  regionName: ad.adRegionName,
  page: ad.page,
  baseCode: ad.baseCode,
  title: ad.title,
  description: ad.description,
  width: ad.width,
  height: ad.height,
  resolution: ad.resolution,
  colorType: ad.colorType,
  extension: ad.extension,
  fileSize: ad.fileSize,
  version: ad.version,
  isFixed: ad.isFixed,
  isLock: ad.isLock,
  lockUserUid: ad.lockUserUid,
  editionName: ad.editionName,
  sectionName: ad.sectionName,
  typeLabel: ad.adRegionName,
  createdUserName: ad.createdUserName,
  updatedUserName: ad.updatedUserName,
  createdAt: ad.createdAt,
  updatedAt: ad.updatedAt,
});
