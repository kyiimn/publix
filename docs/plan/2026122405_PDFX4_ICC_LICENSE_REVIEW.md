# PDF/X-4 ICC 프로파일 라이선스 검토 (2026-12-24)

> 검토 범위: 저장소에 배치된 OutputIntent 프리셋 ICC 3종(`apps/cts/pdf-gen/icc/`, `apps/dtp/pdf-gen/icc/` — 바이트 동일)의 **배포·재배포 허용 여부**.
> 검토 방법: 각 프로파일의 공식 배포처(웹)와 ICC Profile Registry·Debian/Ubuntu 패키지 저작권 문서의 라이선스 문언을 대조했다. 최종 법적 판단은 법무 검토가 필요하며, 아래 문언 근거는 2026-12-24 조사 시점의 것이다.

## 파일 식별값 (저장소 실측)

| 파일 | 전체 MD5 | Profile ID (헤더) | 공개된 식별값 일치 |
| --- | --- | --- | --- |
| `ISOcoated_v2_eci.icc` | `bda07efcacf5377e91edacb0454ea7e5` | `e798cc1d9f659a6155ac35ad9ac383bb` (저장값) | e798cc1d…는 ECI 배포본의 공인 Profile ID |
| `JapanColor2001Coated.icc` | `4cb167869183b59bbad20fb90ccf3e0c` | 0 → 계산값 `4cb167869183b59bbad20fb90ccf3e0c` | 계산 ID = 프리셋 가드값 |
| `WAN-IFRAnewspaper26v5.icc` | `59f9593f1cfd16a3cc9138c5f17a9106` | 0 → 계산값 `32359b033c207fdda891709ea3b9ccc8` | DUON 포털 공개 해시 `32359B03…`와 일치(ICC ID 기준) |

## 1. ISOcoated_v2_eci.icc — FOGRA39 프리셋

- **출처/저작권:** © 2007 European Color Initiative(eci.org). FOGRA39L 데이터 기반, Heidelberg PrintOpen으로 생성. Debian/Ubuntu `icc-profiles` 패키지 저작권 문서는 `ISOcoated_v2_eci.icc`를 "Copyright: 2000-2006 Heidelberger Druckmaschinen AG, License: HEIDELBERG"로 기록한다.
- **HEIDELBERG 라이선스(2003, Debian 수록 원문 기준) 요지:**
  - 표준 인쇄 조건용 제네릭 프로파일에 대해 **무료 사용·무료 배포 허용**.
  - **재배포 허용**: 단, 프로파일과 **항상 이 LICENSE를 함께 배포**하고, 제3자가 동의하는 조건. **다른 소프트웨어와 묶어 재배포 가능**.
  - 프로파일 배포에 대한 **대가 청구 금지**, 프로파일 **수정/태그 변경 금지**.
- **ECI 문언(PSO 세트에 적용된 변형):** "may be used, embedded, exchanged, and shared without restriction. It may not be altered or sold without written permission of ECI" — 무제한 공유 허용, 수정·판매만 금지.
- **판정: 재배포 가능(조건부).** 무료·무수정 배포가 전제이며, HEIDELBERG 문언 기준으로 **LICENSE 문안을 프로파일과 함께 동봉**해야 한다. 수정·유료 판매 금지. → 준수 조치 완료: `icc/LICENSE-ISOcoated_v2_eci.txt` 동봉.

## 2. JapanColor2001Coated.icc — JC200103 프리셋

- **출처/저작권:** Japan Color 2001 Coated는 TC130 Japan National Committee(JPMA)가 ICC Characterization Data Registry에 등록한 JC200103 데이터셋의 표준 프로파일이며, Copyright: X-Rite, Inc. Adobe가 애플리케이션에 동봉 배포해 온 프로파일이기도 하다.
- **JPMA/X-Rite 계열 라이선스(ICC Registry의 JapanColor2011Coated에 명시된 원문; Debian `JPMA` 라이선스 동일):** "This profile is made available by JPMA, with permission of X-Rite, Incorporated and may be **used, embedded, exchanged, and shared without restriction**. However, it may **not be altered, or sold (whether standing alone or incorporated into commercial products)** without written permission of X-Rite."
- **Adobe Color Profile License**는 `Japan Color 2001 Coated`를 명시적으로 포함하며: standalone 배포·이미지 파일 내 임베드 배포 허용, 수정 금지, 저작권 고지 유지·보증 배제 문구 동반 조건.
- **판정: 재배포 가능(조건부).** 무수정 사용·임베드·교환·공유가 무제한 허용된다. 수정 금지, 단독/상용 제품 내 판매 금지. PDF 임베드는 라이선스가 명시 허용하는 용법이다. → 준수 조치 완료: `icc/LICENSE-JapanColor2001Coated.txt` 동봉.

## 3. WAN-IFRAnewspaper26v5.icc — wan-ifra-newspaper26v5 프리셋

- **출처/저작권:** © WAN-IFRA(World Printers Forum). 2015년 WAN-IFRA가 Swedish Graphic Companies' Federation과 함께 ISO 12647-3:2013 반영판으로 발표.
- **공식 페이지 문언(wan-ifra.org/wpf/icc/):** "Downloading of the standard profile is **free of charge and without restriction**. © WAN-IFRA" — 무료 다운로드를 명시할 뿐 **재배포 허락 문구는 별도로 없다**.
- **부가 사실:** 2026-03 기준 DUON 포털이 "프로파일이 WAN-IFRA 사이트에서 더는 제공되지 않는다"고 기록(배포 중단 추세). 저장소 파일의 계산 Profile ID는 공개 해시 `32359B03…`와 일치해 정본 대비 식별값 검증은 통과했다.
- **판정: 재배포·상용화 가능(2026-12-25 사용자 확인 반영).** `https://wan-ifra.org/wpf/icc/` 기준 무료 사용·재배포·상용화가 허가됨을 사용자가 확인했다. 프로파일 수정 금지·무보증("as is") 고지는 유지한다. → 동봉 완료: `icc/LICENSE-WAN-IFRAnewspaper26v5.txt`.

## 결론·잔여 액션

- 세 프로파일 모두 **수정 금지·단독 유료 판매 금지**이며, 사용·임베드·공유는 허용 범위 안이다. PDF/X-4 OutputIntent로 PDF에 임베드하는 용법은 세 라이선스 모두에서 문제되지 않는다.
- **동봉 조치(완료):** 각 `icc/` 디렉터리에 LICENSE 텍스트 3종 추가(HEIDELBERG/ECI, JPMA/X-Rite+Adobe, WAN-IFRA 공식 문언).
- **완료(2026-12-25):** WAN-IFRA 재배포·상용화 허가 확인 완료(`https://wan-ifra.org/wpf/icc/`, 사용자 확인 반영).
- **참고 확인 사항:** ① `ISOcoated_v2_eci`의 HEIDELBERG·ECI 중 우선 적용 문언 확인(둘 다 재배포 허용이므로 실무 위험 낮음) ② 배포 시 Adobe Color Profile License 요건(보증 배제 문구 동반) 충족 검토.

## 출처

- ECI downloads: https://eci.org/en/downloads
- ECI offset profiles: https://eci.org/doku.php_id=en_colorstandards_offset.html
- Debian icc-profiles copyright: https://tracker.debian.org/media/packages/i/icc-profiles/copyright-2.1-2 (HEIDELBERG/ECI/JPMA 원문)
- ICC Profile Registry — JapanColor2011Coated: https://registry.color.org/profile-registry/JapanColor2011Coated
- ICC CMYK Registry — JC200103: https://registry.color.org/cmyk-registry/jc200103
- Adobe Color Profile License Agreement(Ricoh 수록): https://help.ricohsoftware.com/swinfocenter/ricoh-software-licenses/en-US/afp_res_inst/notices_nclicense.pdf
- WAN-IFRA profile page: https://wan-ifra.org/wpf/icc/
- GXpress(2015-07-16): https://www.gxpress.net/article/2683/new-colour-profile-updates-on-news-ink-coverage
- DUON 포털(공개 해시·제공 중단 기록): https://duon.zendesk.com/hc/en-us/articles/15121935919004
- ISOcoated_v2 profile info(ECI 배포 PDF): https://sources.debian.org/src/icc-profiles/2.0.1-1/ISOcoated_v2_info.pdf/
