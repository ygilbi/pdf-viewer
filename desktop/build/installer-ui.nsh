; Advanced PDF - the installer's look (electron-builder assisted NSIS installer, MUI2).
; UTF-8 with BOM: Hebrew text. Included from installer.nsh (`!include /CHARSET=UTF8`).
;
; Interactive install: Welcome ("Install") -> progress -> Finish ("Run Advanced PDF").
; Graphite pages, the P icon (installerSidebar.bmp / installerHeader.bmp, drawn by
; scripts/make-icons.py), a flat tape-yellow progress bar, Hebrew right-to-left.
; Silent installs (/S - the in-app update manager and the CI smoke test) show no page at all,
; and per-user / no-admin is unchanged: customInstallMode always picks "only for me".
; Nothing here launches anything except the Finish page's own "Run Advanced PDF" checkbox
; (MUI_FINISHPAGE_RUN = the app exe; the user can untick it).

!define PDFV_BG "17191C"        ; graphite-900  (= installerSidebar.bmp background)
!define PDFV_PANEL "22252A"     ; graphite-800
!define PDFV_FG "EDEDEA"
!define PDFV_MUTED "A9A59C"     ; graphite-400
; COLORREF (0x00BBGGRR) twins for the progress bar messages
!define PDFV_TAPE_CR 0x0000A8E0 ; E0A800
!define PDFV_PANEL_CR 0x002A2522

!define MUI_BGCOLOR "${PDFV_BG}"
!define MUI_TEXTCOLOR "${PDFV_FG}"
!define MUI_INSTFILESPAGE_PROGRESSBAR "smooth"
!define MUI_INSTFILESPAGE_COLORS "${PDFV_FG} ${PDFV_PANEL}"

!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT pdfvGuiInit
!endif

; Always per-user (no "for all users" page, never elevation).
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Advanced PDF"
  !define MUI_WELCOMEPAGE_TITLE_3LINES
  !define MUI_WELCOMEPAGE_TEXT "צפייה בתוכניות PDF, כיול קנה מידה ומדידה עליהן.$\r$\n$\r$\nגרסה ${VERSION}$\r$\nמותקן למשתמש הנוכחי בלבד, בלי הרשאות מנהל.$\r$\nההתקנה לוקחת פחות מדקה."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW pdfvWelcomeShow
  !insertmacro MUI_PAGE_WELCOME

  Var pdfvTitleFont
  Var pdfvTextFont

  Function pdfvGuiInit
    ; The window behind the pages (button strip, branding line) in graphite too.
    SetCtlColors $HWNDPARENT "${PDFV_FG}" "${PDFV_BG}"
    SetCtlColors $mui.Branding.Text "${PDFV_MUTED}" "${PDFV_BG}"
    SetCtlColors $mui.Branding.Background "${PDFV_MUTED}" "${PDFV_BG}"
    CreateFont $pdfvTitleFont "Segoe UI Semibold" 20 600
    CreateFont $pdfvTextFont "Segoe UI" 10 400
  FunctionEnd

  Function pdfvWelcomeShow
    SendMessage $mui.WelcomePage.Title ${WM_SETFONT} $pdfvTitleFont 1
    SendMessage $mui.WelcomePage.Text ${WM_SETFONT} $pdfvTextFont 1
    ; Already installed (the registry has its folder): this run updates it.
    ${If} $perUserInstallationFolder != ""
      SendMessage $mui.WelcomePage.Title ${WM_SETTEXT} 0 "STR:עדכון Advanced PDF"
      SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:עדכן"
    ${Else}
      SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:התקן"
    ${EndIf}
  FunctionEnd
!macroend

; Inserted right before the progress page: style that page.
!macro customPageAfterChangeDir
  !define MUI_PAGE_HEADER_TEXT "מתקין את Advanced PDF"
  !define MUI_PAGE_HEADER_SUBTEXT "מעתיק קבצים ורושם את התוכנה."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW pdfvInstFilesShow
  !define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "ההתקנה הסתיימה"
  !define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT " "

  Function pdfvInstFilesShow
    ; Only the progress and Cancel here: no greyed-out Back / Next, no branding line.
    ShowWindow $mui.Button.Back ${SW_HIDE}
    ShowWindow $mui.Button.Next ${SW_HIDE}
    ; The corner "Advanced PDF x.y.z" is two controls (1028 + its etched copy 1256): hide both.
    ShowWindow $mui.Branding.Text ${SW_HIDE}
    ShowWindow $mui.Branding.Background ${SW_HIDE}
    ShowWindow $mui.Line.Standard ${SW_HIDE}
    FindWindow $0 "#32770" "" $HWNDPARENT
    SetCtlColors $0 "${PDFV_FG}" "${PDFV_BG}"
    GetDlgItem $1 $0 1006   ; status line
    SetCtlColors $1 "${PDFV_MUTED}" "${PDFV_BG}"
    SendMessage $1 ${WM_SETFONT} $pdfvTextFont 1
    SendMessage $1 ${WM_SETTEXT} 0 "STR:רק רגע…"
    GetDlgItem $1 $0 1004   ; progress bar: flat, tape yellow on graphite
    System::Call 'uxtheme::SetWindowTheme(p r1, w " ", w " ")'
    SendMessage $1 0x0409 0 ${PDFV_TAPE_CR}   ; PBM_SETBARCOLOR
    SendMessage $1 0x2001 0 ${PDFV_PANEL_CR}  ; PBM_SETBKCOLOR
  FunctionEnd
!macroend

!macro customFinishPage
  !define MUI_FINISHPAGE_TITLE "Advanced PDF מוכן"
  !define MUI_FINISHPAGE_TITLE_3LINES
  !define MUI_FINISHPAGE_TEXT "התוכנה נמצאת בתפריט התחל ועל שולחן העבודה.$\r$\n$\r$\nבפתיחה הראשונה היא תשאל פעם אחת אם להגדיר אותה כתוכנת ה-PDF הראשית. אפשר לשנות את זה בכל עת ב„הגדרות התוכנה”."
  !define MUI_FINISHPAGE_RUN "$appExe"
  !define MUI_FINISHPAGE_RUN_TEXT "הפעל את Advanced PDF עכשיו"
  !define MUI_FINISHPAGE_BUTTON "סיום"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW pdfvFinishShow
  !insertmacro MUI_PAGE_FINISH

  Function pdfvFinishShow
    ShowWindow $mui.Button.Next ${SW_SHOW}   ; hidden on the progress page; Back stays hidden
    SendMessage $mui.FinishPage.Title ${WM_SETFONT} $pdfvTitleFont 1
    SendMessage $mui.FinishPage.Text ${WM_SETFONT} $pdfvTextFont 1
    SendMessage $mui.FinishPage.Run ${WM_SETFONT} $pdfvTextFont 1
  FunctionEnd
!macroend
