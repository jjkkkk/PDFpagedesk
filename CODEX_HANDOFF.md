# PDF 페이지 데스크 인수인계

- 프로젝트는 [jjkkkk/PDFpagedesk](https://github.com/jjkkkk/PDFpagedesk) 비공개 저장소의 main 브랜치를 기준으로 한다. Windows 10/11 x64, 내장 Python 3.12, PyMuPDF, Edge 또는 Chrome을 사용한다.
- 최신 배포는 v1.9.1이다. PDFPageDesk/에 앱 소스가 있으며 실행 파일·런타임·아이콘은 같은 버전의 Windows x64 ZIP에 포함된다.
- 주요 기능은 탭과 독립 창, 페이지 편집·검색·출력, 창 간 복사, 복구와 업데이트다. 1.8에서 고정 실행기와 버전 전환을 도입했다. 상세 이력은 CHANGELOG.md를 확인한다.
- Launcher.c와 Launch.py는 시작 및 기본 앱 등록, install.py와 stable_launch.py는 설치와 버전 선택, updates.py는 ZIP 검사, WindowsShell.py는 Windows 연동, app.py는 PDF와 로컬 서버, app.js·index.html·style.css는 화면을 담당한다.
- 고정 경로는 %LOCALAPPDATA%\Programs\PDFPageDesk\PDFPageDesk.exe다. 사용자 데이터는 %LOCALAPPDATA%\PDFPageDesk에 있다. 업데이트 때 설정·복구 데이터와 기본 앱 경로를 유지한다.
- 이전 검증에서 1.7 Chromium 탐색·복사·실행 취소, 1.7→1.8 이전, 모의 후속 버전 전환, 구버전 거부, ZIP 검사와 태그 파일 해시 비교가 통과했다. Windows 탐색기 더블클릭과 실제 기본 앱 유지 동작은 미검증이다. 릴리스 첨부 실패와 대응은 BUGS.md를 참조한다.
- ROADMAP.md의 R04는 검토 중이며 R05~R08, R11~R13, R18이 제작 예정이며 R22는 보류다. 제작 명세에 작업량을 포함한다. 승인된 새 제작 범위는 없다. 다음 제작 요청 시 GitHub 기록과 대화를 합쳐 명세를 제시하고 사용자 확인을 기다린다.
- R19 완료. Chromium에서 파일 순서와 범위, 취소, 잘못된 범위, 새 탭 미리보기, 별도 저장, 삽입 및 실행 취소를 확인했다. 출력 내용과 원본 해시, 1.8 업데이트 모의 설치와 GitHub ZIP 재다운로드를 검증했다. Windows 실기 미검증. B01은 계속 발생한다.

- 1.9.1에서 R20·R21 완료. Chromium에서 파일 단일·다중 드래그, 두 목록 이동·삭제·실행 취소, 합치기 출력 및 원본 보존을 확인했다. 1.9 업데이트 모의 검사와 GitHub 파일 대조 통과. Windows 실기 미검증. B01로 ZIP은 태그에 저장하고 릴리스에 연결했다.
