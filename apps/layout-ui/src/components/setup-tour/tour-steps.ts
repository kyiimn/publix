import type { WizardProgress } from '@paper-gen/dto';

export type PresetContext = {
  readonly mediaUid: string;
  readonly pageStructUid?: string;
  readonly pageHeaderUid?: string;
};

export type PresetButtonConfig = {
  readonly label: string;
  readonly endpoint: string;
  readonly buildBody: (ctx: PresetContext) => Record<string, unknown>;
};

export type TourSubStep = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly spotlightTarget?: string;
  readonly expectedPath?: string;
  readonly presets?: readonly PresetButtonConfig[];
  readonly detectCondition?: (progress: WizardProgress) => boolean;
  readonly blockSidebar: boolean;
};

export type TourStep = {
  readonly id: string;
  readonly title: string;
  readonly required: boolean;
  readonly subSteps: readonly TourSubStep[];
};

const SECTION_PRESETS: readonly PresetButtonConfig[] = [
  { label: 'A 종합', endpoint: '/admin/section', buildBody: () => ({ code: 'A', name: '종합', sort: 1, isUse: true }) },
  { label: 'B 경제', endpoint: '/admin/section', buildBody: () => ({ code: 'B', name: '경제', sort: 2, isUse: true }) },
  { label: 'C 문화', endpoint: '/admin/section', buildBody: () => ({ code: 'C', name: '문화', sort: 3, isUse: true }) },
  { label: 'D 스포츠', endpoint: '/admin/section', buildBody: () => ({ code: 'D', name: '스포츠', sort: 4, isUse: true }) },
];

const EDITION_PRESETS: readonly PresetButtonConfig[] = [
  { label: '1판', endpoint: '/admin/edition', buildBody: () => ({ id: '1', name: '1판', sort: 1, isUse: true }) },
  { label: '2판', endpoint: '/admin/edition', buildBody: () => ({ id: '2', name: '2판', sort: 2, isUse: true }) },
  { label: '3판', endpoint: '/admin/edition', buildBody: () => ({ id: '3', name: '3판', sort: 3, isUse: true }) },
];

const REGION_PRESETS: readonly PresetButtonConfig[] = [
  { label: 'S 서울', endpoint: '/admin/region', buildBody: () => ({ code: 'S', name: '서울', sort: 1, isUse: true }) },
  { label: 'G 경기', endpoint: '/admin/region', buildBody: () => ({ code: 'G', name: '경기', sort: 2, isUse: true }) },
  { label: 'I 인천', endpoint: '/admin/region', buildBody: () => ({ code: 'I', name: '인천', sort: 3, isUse: true }) },
];

const AD_REGION_PRESETS: readonly PresetButtonConfig[] = [
  { label: 'AD 전체광고', endpoint: '/admin/ad-region', buildBody: () => ({ code: 'AD', name: '전체광고', sort: 1, isUse: true }) },
  { label: 'SL 서울광고', endpoint: '/admin/ad-region', buildBody: () => ({ code: 'SL', name: '서울광고', sort: 2, isUse: true }) },
  { label: 'GG 경기광고', endpoint: '/admin/ad-region', buildBody: () => ({ code: 'GG', name: '경기광고', sort: 3, isUse: true }) },
];

const COLOR_PRESETS: readonly PresetButtonConfig[] = [
  { label: '검정', endpoint: '/admin/color-info', buildBody: () => ({ name: '검정', c: 0, m: 0, y: 0, k: 100, sort: 1, isUse: true }) },
];

const PAGE_PRESETS: readonly PresetButtonConfig[] = [
  { label: '종합', endpoint: '/admin/page', buildBody: () => ({ name: '종합', sort: 1, isUse: true }) },
  { label: '정치', endpoint: '/admin/page', buildBody: () => ({ name: '정치', sort: 2, isUse: true }) },
  { label: '경제', endpoint: '/admin/page', buildBody: () => ({ name: '경제', sort: 3, isUse: true }) },
  { label: '사회', endpoint: '/admin/page', buildBody: () => ({ name: '사회', sort: 4, isUse: true }) },
  { label: '문화', endpoint: '/admin/page', buildBody: () => ({ name: '문화', sort: 5, isUse: true }) },
  { label: '스포츠', endpoint: '/admin/page', buildBody: () => ({ name: '스포츠', sort: 6, isUse: true }) },
  { label: '오피니언', endpoint: '/admin/page', buildBody: () => ({ name: '오피니언', sort: 7, isUse: true }) },
  { label: '전면광고', endpoint: '/admin/page', buildBody: () => ({ name: '전면광고', sort: 8, isUse: true }) },
];

const PAGE_STRUCT_PRESETS: readonly PresetButtonConfig[] = [
  {
    label: '브로드시트',
    endpoint: '/admin/page-struct',
    buildBody: () => ({
      name: '브로드시트',
      data: {
        width: 391,
        height: 545,
        paddingTop: 10,
        paddingBottom: 10,
        paddingLeft: 15.5,
        paddingRight: 15.5,
        columns: [61.75, 61.75, 61.75, 61.75, 61.75, 61.75],
        gap: 5,
        textStyle: {},
        paragraphStyle: {},
      },
      sort: 1,
      isUse: true,
    }),
  },
  {
    label: '타블로이드',
    endpoint: '/admin/page-struct',
    buildBody: () => ({
      name: '타블로이드',
      data: {
        width: 254,
        height: 374,
        paddingTop: 10,
        paddingBottom: 10,
        paddingLeft: 10,
        paddingRight: 10,
        columns: [56, 56, 56, 56],
        gap: 5,
        textStyle: {},
        paragraphStyle: {},
      },
      sort: 2,
      isUse: true,
    }),
  },
];

const AD_INFO_PRESETS: readonly PresetButtonConfig[] = [
  { label: '5단', endpoint: '/admin/ad-info', buildBody: () => ({ name: '5단', width: 360, height: 159, sort: 1, isUse: true }) },
  { label: '9단21', endpoint: '/admin/ad-info', buildBody: () => ({ name: '9단21', width: 214, height: 290, sort: 2, isUse: true }) },
  { label: '15단', endpoint: '/admin/ad-info', buildBody: () => ({ name: '15단', width: 360, height: 496, sort: 3, isUse: true }) },
];

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: 'welcome',
    title: '시스템 초기화 투어',
    required: true,
    subSteps: [
      {
        id: 'welcome-intro',
        title: '환영합니다',
        description: '총 8단계로 시스템을 초기화합니다. [시작하기]를 누르면 매체 등록부터 안내합니다.',
        blockSidebar: true,
      },
    ],
  },
  {
    id: 'media',
    title: '매체 등록',
    required: true,
    subSteps: [
      {
        id: 'media-menu',
        title: '매체 메뉴',
        description: '좌측 "매체" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-media"]',
        blockSidebar: false,
      },
      {
        id: 'media-add',
        title: '매체 추가',
        description: '"매체 추가" 버튼을 눌러 매체를 등록하세요.',
        spotlightTarget: '[data-tour="media-add-btn"]',
        expectedPath: '/admin/media',
        blockSidebar: true,
        detectCondition: (p) => p.media >= 1,
      },
    ],
  },
  {
    id: 'user',
    title: '부서 & 사용자',
    required: false,
    subSteps: [
      {
        id: 'dept-menu',
        title: '부서 메뉴',
        description: '좌측 "부서" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-dept"]',
        blockSidebar: false,
      },
      {
        id: 'dept-add',
        title: '부서 추가',
        description: '"부서 추가" 버튼을 눌러 부서를 등록하세요.',
        spotlightTarget: '[data-tour="dept-add-btn"]',
        expectedPath: '/admin/dept',
        blockSidebar: true,
      },
      {
        id: 'user-menu',
        title: '사용자 메뉴',
        description: '좌측 "사용자" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-user"]',
        blockSidebar: false,
      },
      {
        id: 'user-add',
        title: '사용자 추가',
        description: '"사용자 추가" 버튼을 눌러 사용자를 등록하세요.',
        spotlightTarget: '[data-tour="user-add-btn"]',
        expectedPath: '/admin/user',
        blockSidebar: true,
      },
    ],
  },
  {
    id: 'publish-codes',
    title: '발행 코드',
    required: true,
    subSteps: [
      {
        id: 'section-menu',
        title: '섹션 메뉴',
        description: '좌측 "섹션" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-section"]',
        blockSidebar: false,
      },
      {
        id: 'section-add',
        title: '섹션 등록',
        description: '섹션을 등록하세요. 빠른 추가 버튼을 사용할 수 있습니다.',
        spotlightTarget: '[data-tour="section-add-btn"]',
        expectedPath: '/admin/section',
        presets: SECTION_PRESETS,
        blockSidebar: true,
      },
      {
        id: 'edition-menu',
        title: '판 메뉴',
        description: '좌측 "판" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-edition"]',
        blockSidebar: false,
      },
      {
        id: 'edition-add',
        title: '판 등록',
        description: '판을 등록하세요.',
        spotlightTarget: '[data-tour="edition-add-btn"]',
        expectedPath: '/admin/edition',
        presets: EDITION_PRESETS,
        blockSidebar: true,
      },
      {
        id: 'region-menu',
        title: '지역 메뉴',
        description: '좌측 "지역" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-region"]',
        blockSidebar: false,
      },
      {
        id: 'region-add',
        title: '지역 등록',
        description: '지역을 등록하세요.',
        spotlightTarget: '[data-tour="region-add-btn"]',
        expectedPath: '/admin/region',
        presets: REGION_PRESETS,
        blockSidebar: true,
      },
      {
        id: 'ad-region-menu',
        title: '광고지역 메뉴',
        description: '좌측 "광고지역" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-ad-region"]',
        blockSidebar: false,
      },
      {
        id: 'ad-region-add',
        title: '광고지역 등록',
        description: '광고지역을 등록하세요.',
        spotlightTarget: '[data-tour="ad-region-add-btn"]',
        expectedPath: '/admin/ad-region',
        presets: AD_REGION_PRESETS,
        blockSidebar: true,
        detectCondition: (p) => p.section >= 1 && p.edition >= 1 && p.region >= 1 && p.adRegion >= 1,
      },
    ],
  },
  {
    id: 'layout-basics',
    title: '조판 기본',
    required: true,
    subSteps: [
      {
        id: 'font-menu',
        title: '글꼴 메뉴',
        description: '좌측 "글꼴" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-font-info"]',
        blockSidebar: false,
      },
      {
        id: 'font-add',
        title: '글꼴 추가',
        description: '글꼴을 추가하세요. (글꼴 파일 업로드 필요)',
        spotlightTarget: '[data-tour="font-info-add-btn"]',
        expectedPath: '/admin/font-info',
        blockSidebar: true,
      },
      {
        id: 'color-menu',
        title: '색상 메뉴',
        description: '좌측 "색상" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-color-info"]',
        blockSidebar: false,
      },
      {
        id: 'color-add',
        title: '색상 추가',
        description: '색상을 추가하세요.',
        spotlightTarget: '[data-tour="color-info-add-btn"]',
        expectedPath: '/admin/color-info',
        presets: COLOR_PRESETS,
        blockSidebar: true,
      },
      {
        id: 'page-menu',
        title: '면정보 메뉴',
        description: '좌측 "면정보" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-page"]',
        blockSidebar: false,
      },
      {
        id: 'page-add',
        title: '면정보 추가',
        description: '면정보를 추가하세요.',
        spotlightTarget: '[data-tour="page-add-btn"]',
        expectedPath: '/admin/page',
        presets: PAGE_PRESETS,
        blockSidebar: true,
        detectCondition: (p) => p.fontInfo >= 1 && p.colorInfo >= 1 && p.pageInfo >= 1,
      },
    ],
  },
  {
    id: 'page-struct',
    title: '지면구조',
    required: true,
    subSteps: [
      {
        id: 'page-struct-menu',
        title: '지면구조 메뉴',
        description: '좌측 "지면구조" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-page-struct"]',
        blockSidebar: false,
      },
      {
        id: 'page-struct-add',
        title: '지면구조 추가',
        description: '지면구조를 추가하세요.',
        spotlightTarget: '[data-tour="page-struct-add-btn"]',
        expectedPath: '/admin/page-struct',
        presets: PAGE_STRUCT_PRESETS,
        blockSidebar: true,
        detectCondition: (p) => p.pageStruct >= 1,
      },
    ],
  },
  {
    id: 'ad-holiday',
    title: '광고규격 & 휴간일',
    required: false,
    subSteps: [
      {
        id: 'ad-info-menu',
        title: '광고규격 메뉴',
        description: '좌측 "광고규격" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-ad-info"]',
        blockSidebar: false,
      },
      {
        id: 'ad-info-add',
        title: '광고규격 추가',
        description: '광고규격을 추가하세요.',
        spotlightTarget: '[data-tour="ad-info-add-btn"]',
        expectedPath: '/admin/ad-info',
        presets: AD_INFO_PRESETS,
        blockSidebar: true,
      },
      {
        id: 'holiday-menu',
        title: '휴간일 메뉴',
        description: '좌측 "휴간일" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-holiday"]',
        blockSidebar: false,
      },
      {
        id: 'holiday-auto',
        title: '공휴일 자동 생성',
        description: '"자동(공휴일)" 버튼을 눌러 공휴일을 생성하세요.',
        spotlightTarget: '[data-tour="holiday-auto-btn"]',
        expectedPath: '/admin/holiday',
        blockSidebar: true,
      },
    ],
  },
  {
    id: 'header',
    title: '면머리',
    required: true,
    subSteps: [
      {
        id: 'header-menu',
        title: '면머리 메뉴',
        description: '좌측 "면머리" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="planner-header"]',
        blockSidebar: false,
      },
      {
        id: 'header-add',
        title: '면머리 추가',
        description: '"면머리 추가" 버튼을 눌러 편집 화면으로 이동하세요.',
        spotlightTarget: '[data-tour="header-add-btn"]',
        expectedPath: '/planner/header',
        blockSidebar: true,
      },
      {
        id: 'header-edit',
        title: '기본 면머리 생성',
        description: '편집 화면에서 "기본 면머리 자동 생성" 버튼을 누르고 저장하세요.',
        expectedPath: '/planner/header/$uid',
        blockSidebar: true,
        detectCondition: (p) => p.pageHeader >= 1,
      },
    ],
  },
  {
    id: 'weekly-plan',
    title: '주간계획',
    required: true,
    subSteps: [
      {
        id: 'weekly-menu',
        title: '주간계획 메뉴',
        description: '좌측 "주간계획" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="planner-weekly"]',
        blockSidebar: false,
      },
      {
        id: 'weekly-add',
        title: '지면 추가',
        description: '"지면 추가" 버튼을 눌러 주간계획을 등록하세요.',
        spotlightTarget: '[data-tour="weekly-add-btn"]',
        expectedPath: '/planner/weekly',
        blockSidebar: true,
        detectCondition: (p) => p.weekPlan >= 1,
      },
    ],
  },
  {
    id: 'output',
    title: '전송',
    required: false,
    subSteps: [
      {
        id: 'output-menu',
        title: '전송 메뉴',
        description: '좌측 "전송" 메뉴를 클릭하세요.',
        spotlightTarget: '[data-tour="admin-output"]',
        blockSidebar: false,
      },
      {
        id: 'output-add',
        title: '전송 추가',
        description: '"전송 추가" 버튼을 눌러 전송 설정을 등록하세요.',
        spotlightTarget: '[data-tour="output-add-btn"]',
        expectedPath: '/admin/output',
        blockSidebar: true,
      },
    ],
  },
  {
    id: 'complete',
    title: '초기화 완료',
    required: true,
    subSteps: [
      {
        id: 'complete-summary',
        title: '완료',
        description: '시스템 초기화가 완료되었습니다. "첫 일일계획 만들기"로 바로 시작하거나 관리 페이지로 이동할 수 있습니다.',
        blockSidebar: true,
      },
    ],
  },
] as const;
