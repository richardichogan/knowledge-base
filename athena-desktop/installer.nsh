; Athena Chat is now the floating chat inside the main window: remove the shortcuts older versions created.
!macro removeAthenaChatShortcuts
  Delete "$DESKTOP\Athena Chat.lnk"
  !ifdef MENU_FILENAME
    Delete "$SMPROGRAMS\${MENU_FILENAME}\Athena Chat.lnk"
  !else
    Delete "$SMPROGRAMS\Athena Chat.lnk"
  !endif
!macroend

!macro customInstall
  !insertmacro removeAthenaChatShortcuts
!macroend

!macro customUnInstall
  !insertmacro removeAthenaChatShortcuts
!macroend
