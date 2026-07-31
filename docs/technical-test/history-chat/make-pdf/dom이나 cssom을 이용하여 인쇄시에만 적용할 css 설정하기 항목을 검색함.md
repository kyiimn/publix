DOM과 CSSOM을 사용하여 인쇄 시에만 적용되는 스타일을 동적으로 설정하는 방법은 크게 두 가지가 있습니다.

CSSOM (insertRule): 자바스크립트로 @media print 블록을 동적으로 주입하는 방법.
DOM Event (beforeprint): 인쇄 직전에 DOM 자체를 변경하거나 클래스를 토글하는 방법.
현재 만드시는 LayoutDocumentElement (Web Component/Shadow DOM) 환경에 맞춰 설명해 드리겠습니다.

방법 1: CSSOM을 이용해 @media print 규칙 주입하기 (권장)
가장 표준적이고 성능이 좋은 방법입니다. 컴포넌트 내부의 sheet에 접근하여 인쇄용 규칙을 추가합니다.

이 방식은 사용자가 설정한 여백(margin)이나 크기 등을 동적으로 반영해야 할 때 유용합니다.

private _initRoot() {
  // ... (기존 스타일 시트 생성 코드)
  const styleEl = document.createElement('style');
  this._shadowRoot.appendChild(styleEl);
  const sheet = styleEl.sheet;

  if (sheet) {
    // 1. 일반 스타일 (화면용)
    sheet.insertRule(`
      :host { 
        display: inline-block; 
        /* ... 기타 스타일 */ 
      }
    `, 0);

    // 2. [핵심] 인쇄용 스타일 (@media print) 주입
    // CSSOM을 사용해 동적으로 규칙을 만듭니다.
    sheet.insertRule(`
      @media print {
        :host {
          /* 인쇄 시에는 테두리나 그림자를 없애고 싶을 때 */
          box-shadow: none !important;
          border: none !important;
          
          /* 페이지 강제 나눔 방지 등 */
          break-inside: avoid;
          display: block !important;
        }

        /* 배경색 강제 출력 (브라우저 옵션 무시 시도) */
        * {
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
      }
    `, sheet.cssRules.length); // 맨 마지막에 추가
  }
}
방법 2: DOM 이벤트를 이용한 로직 처리 (beforeprint)
단순 스타일 변경이 아니라, "인쇄할 때는 특정 요소를 숨기거나, 해상도 높은 이미지로 교체" 하는 등 DOM 구조나 데이터를 바꿔야 할 때 사용합니다.

window 객체의 beforeprint와 afterprint 이벤트를 리스닝합니다.

export class LayoutDocumentElement extends HTMLElement {
  
  connectedCallback() {
    this._initRoot();
    
    // 인쇄 감지 리스너 등록
    window.addEventListener('beforeprint', this._handlePrintStart);
    window.addEventListener('afterprint', this._handlePrintEnd);
  }

  disconnectedCallback() {
    // 리스너 해제 (메모리 누수 방지)
    window.removeEventListener('beforeprint', this._handlePrintStart);
    window.removeEventListener('afterprint', this._handlePrintEnd);
  }

  // 인쇄 대화상자가 뜨기 직전 실행
  private _handlePrintStart = () => {
    // 예: 편집용 가이드라인(그리드, 빨간 박스 등)을 숨김
    this.classList.add('printing-mode');
    
    // 예: Shadow DOM 내부 스타일 직접 제어
    if (this._shadowRoot) {
      const guideLines = this._shadowRoot.querySelectorAll('.guide-line');
      guideLines.forEach(el => (el as HTMLElement).style.display = 'none');
    }
  };

  // 인쇄가 끝나거나 취소되면 실행
  private _handlePrintEnd = () => {
    // 원상 복구
    this.classList.remove('printing-mode');
    
    if (this._shadowRoot) {
      const guideLines = this._shadowRoot.querySelectorAll('.guide-line');
      guideLines.forEach(el => (el as HTMLElement).style.display = '');
    }
  };
}
방법 3: CSSOM 변수 활용 (가장 세련된 방법)
CSS 변수를 활용하면 자바스크립트 로직 없이도 스타일을 제어할 수 있습니다.

CSS 설정 (Shadow DOM 내부):

:host {
  /* 기본값은 화면용 색상 */
  --bg-color: #f0f0f0; 
  background-color: var(--bg-color);
}

@media print {
  :host {
    /* 인쇄 시에는 흰색으로 변경 */
    --bg-color: white !important;
  }
}
JS: 별도의 JS 코드가 필요 없습니다. 브라우저가 알아서 처리합니다.

💡 문서 편집기 개발 시 꿀팁
인쇄 기능을 구현 중이시라면 다음 CSS 속성들이 필수적입니다. CSSOM으로 주입할 때 포함시키세요.

page-break-inside: avoid; (또는 break-inside: avoid;)
박스(x-layout-box) 중간에서 페이지가 잘리는 것을 막아줍니다.
print-color-adjust: exact;
사용자 브라우저 설정과 상관없이 배경색과 이미지를 강제로 인쇄하게 합니다. (Chrome/Safari용 -webkit- 접두사 필요)
@page 규칙
용지 여백을 없애거나 설정합니다. (Shadow DOM 내부가 아니라 Global Scope에 있어야 동작하는 경우가 많으므로 주의)
// 전역 설정이 필요한 경우 (보통 document head에 넣어야 함)
const globalStyle = document.createElement('style');
globalStyle.textContent = `
  @page {
    size: auto;
    margin: 0mm; /* 브라우저 기본 헤더/푸터 제거 및 여백 제거 */
  }
`;
document.head.appendChild(globalStyle);