import { EditManager } from 'layout-element/react';
import type { PlaceGunItem } from 'layout-element/react';
import type { ArticleResponse, ImageResponse, AdResponse } from '@paper-gen/dto';

const appendToPlaceGun = (item: PlaceGunItem): void => {
  const manager = EditManager.getInstance();
  const current = manager.placeGunItems;
  manager.loadPlaceGun([...current, item]);
};

export const addArticleToPlaceGun = (article: ArticleResponse): void => {
  appendToPlaceGun({
    contentType: 'text',
    subType: 'article',
    title: article.title,
    sourceId: article.uid,
    content: {
      uid: article.uid,
      title: article.title,
      body: article.content,
    },
  });
};

export const addImageToPlaceGun = (image: ImageResponse): void => {
  appendToPlaceGun({
    contentType: 'image',
    subType: 'image',
    title: image.title,
    sourceId: image.uid,
    content: {
      uid: image.uid,
      caption: image.description ?? '',
      url: `IMAGE/${image.uid}`,
      width: image.width,
      height: image.height,
      dpi: image.resolution,
    },
  });
};

export const addAdToPlaceGun = (ad: AdResponse): void => {
  appendToPlaceGun({
    contentType: 'image',
    subType: 'ad',
    title: ad.title,
    sourceId: ad.uid,
    content: {
      uid: ad.uid,
      caption: ad.description ?? '',
      url: `AD/${ad.uid}`,
      width: ad.width,
      height: ad.height,
      dpi: ad.resolution,
    },
  });
};