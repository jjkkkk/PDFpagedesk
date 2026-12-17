# PDF 페이지 데스크 인수인계

- 프로젝트는 [jjkkkk/PDFpagedesk](https://github.com/jjkkkk/PDFpagedesk) 비공개 저장소의 main 브랜치를 기준으로 한다. Windows 10/11 x64, 내장 Python 3.12, PyMuPDF, Edge 또는 Chrome을 사용한다.
- 최신 배포는 v1.8.0이다. 저장소에는 1.7과 1.8 실행용 ZIP이 있다. 현재 앱 소스는 ZIP 안의 PDFPageDesk 폴더에 있다. 다음 승인된 제작 시 최신 태그와 비교해 압축을 푼 소스를 기준으로 관리하고 기존 배포를 보존한다.
- 주요 기능은 탭과 독립 창, 페이지 편집·검색·출력, 창 간 복사, 복구와 업데이트다. 1.8에서 고정 실행기와 버전 전환을 도입했다. 상세 이력은 CHANGELOG.md를 확인한다.
- Launcher.c와 Launch.py는 시작 및 기본 앱 등록, install.py와 stable_launch.py는 설치와 버전 선택, updates.py는 ZIP 검사, WindowsShell.py는 Windows 연동, app.py는 PDF와 로컬 서버, app.js·index.html·style.css는 화면을 담당한다.
- 고정 경로는 %LOCALAPPDATA%\Programs\PDFPageDesk\PDFPageDesk.exe다. 사용자 데이터는 %LOCALAPPDATA%\PDFPageDesk에 있다. 업데이트 때 설정·복구 데이터와 기본 앱 경로를 유지한다.
- 이전 검증에서 1.7 Chromium 탐색·복사·실행 취소, 1.7→1.8 이전, 모의 후속 버전 전환, 구버전 거부, ZIP 검사와 태그 파일 해시 비교가 통과했다. Windows 탐색기 더블클릭과 실제 기본 앱 유지 동작은 미검증이다. 릴리스 첨부 실패와 대응은 BUGS.md를 참조한다.
- ROADMAP.md의 R04는 검토 중이며 R05~R08, R11~R13, R18~R19가 제작 예정이다. 제작 명세에 작업량을 포함한다. 승인된 새 제작 범위는 없다. 다음 제작 요청 시 GitHub 기록과 대화를 합쳐 명세를 제시하고 사용자 확인을 기다린다.
