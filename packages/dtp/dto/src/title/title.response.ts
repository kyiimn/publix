import type { PublicationType } from "./title.enum.js";
import type {
  TitleColorOperation,
  TitleFontPolicyMode,
} from "./title-resource.schema.js";

/** Response type for a title. */
export type TitleResponse = {
  uid: string;
  companyUid: string;
  publicationType: PublicationType;
  name: string;
  subtitle: string | null;
  imprint: string | null;
  series: string | null;
  authorsJson: unknown;
  issn: string | null;
  onixMetadata: unknown;
  sort: number;
  isUse: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Response type for a title font policy. */
export type FontPolicyResponse = {
  uid: string;
  titleUid: string;
  policyMode: TitleFontPolicyMode;
  items: Array<{ fontUid: string; sort: number }>;
  createdAt: string;
  updatedAt: string;
};

/** Response type for a title color override. */
export type ColorOverrideResponse = {
  uid: string;
  titleUid: string;
  items: Array<{
    swatchKey: string;
    operation: TitleColorOperation;
    c: number | null;
    m: number | null;
    y: number | null;
    k: number | null;
    sort: number;
  }>;
  createdAt: string;
  updatedAt: string;
};
