; The service holds its own files open, and outlives the window when the installer closes that
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec 'taskkill /IM redline-service.exe /T /F'
  Pop $0
!macroend

; Uninstalling takes Redline out of the coding agents' configs. Not for updates, which run the uninstaller as well.
!macro NSIS_HOOK_PREUNINSTALL
  ; asks to close Redline first, so cancelling there changes nothing
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  ${If} $UpdateMode <> 1
    DetailPrint "Disconnecting coding agents..."
    ${If} $DeleteAppDataCheckboxState = 1
      nsExec::Exec /TIMEOUT=120000 '"$INSTDIR\redline-service.exe" "$INSTDIR\service\uninstall.mjs" all'
    ${Else}
      nsExec::Exec /TIMEOUT=60000 '"$INSTDIR\redline-service.exe" "$INSTDIR\service\uninstall.mjs"'
    ${EndIf}
    Pop $0
  ${EndIf}
  nsExec::Exec 'taskkill /IM redline-service.exe /T /F'
  Pop $0
!macroend
