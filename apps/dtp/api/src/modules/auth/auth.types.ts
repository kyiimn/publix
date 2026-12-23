import type { CompanyRole } from "@publix/dtp-dto";

export type AuthUserEntity = {
  uid: string;
  loginId: string;
  name: string;
  email: string | null;
  companyUid: string;
  deptUid: string | null;
  companyName: string;
  deptName: string | null;
  companyRole: CompanyRole;
  mcpLimit: number;
  isUse: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type TokenPair = {
  accessToken: string;
  refreshToken: string;
};
