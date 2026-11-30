!macro customInstall
  ; Clear previous Tidyr/Pip app data so every fresh install starts cleanly with onboarding
  RMDir /r "$LOCALAPPDATA\Pip"
  RMDir /r "$APPDATA\tidyr"
  RMDir /r "$APPDATA\@spotless"
  RMDir /r "$APPDATA\Spotless"
!macroend
