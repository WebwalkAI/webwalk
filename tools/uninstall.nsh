; What Webwalk's uninstaller does besides removing the program. The build tool's own script puts this
; in at the start of its uninstall step (the macro's name is the one it looks for), when the app is
; already closed and no file is removed yet.
;
; Left to itself the uninstaller removes the program and leaves the data folder, so a later install
; finds the chats, the Library and the sign-in to ChatGPT as they were. Two things are done about that:
;
; - The sign-in to ChatGPT is always removed: a key to the person's plan does not outlive the program.
;   This deletes the file and cannot take the permission back at OpenAI; signing out in the app does.
; - The person is asked whether their chats, their Library and their settings go too. "No" is the
;   button in front, and a run that was told to ask nothing (/S) keeps them.
;
; Neither happens when the uninstaller is run by an installer: a newer version taking the place of
; this one, or the same version installed again. The build tool marks those runs (isUpdated), and its
; own removal of app data is skipped by the same test.
;
; The one-click uninstaller goes silent by itself after its "are you sure" box, so "silent" does not
; tell a person from a script here; the /S on the command line does. And the box has no silent
; default (/SD), because with one it would never be shown.

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; The data is always in the person's own profile, also when the program was installed for everybody.
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endif}

    Delete "$APPDATA\${APP_FILENAME}\data\chatgpt.json"
    !ifdef APP_PRODUCT_FILENAME
      Delete "$APPDATA\${APP_PRODUCT_FILENAME}\data\chatgpt.json"
    !endif

    ClearErrors
    ${GetParameters} $R0
    ${GetOptions} $R0 "/S" $R1
    ${if} ${Errors}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also remove your chats, your Library and your settings from this computer?$\r$\n$\r$\nNo keeps them for a later install. Your sign-in to ChatGPT is removed either way." IDNO webwalkKeepData
        RMDir /r "$APPDATA\${APP_FILENAME}"
        !ifdef APP_PRODUCT_FILENAME
          RMDir /r "$APPDATA\${APP_PRODUCT_FILENAME}"
        !endif
        !ifdef APP_PACKAGE_NAME
          RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"
          ; A newer version that was downloaded and not installed yet.
          RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
        !endif
      webwalkKeepData:
    ${endif}
    ClearErrors

    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
  ${endif}
!macroend
