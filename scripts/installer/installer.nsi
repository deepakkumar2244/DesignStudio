Unicode true
ManifestDPIAware true
SetCompressor zlib
RequestExecutionLevel user
!include "MUI2.nsh"
!include "x64.nsh"

!define PRODUCT "DesignStudio"
!define VERSION "0.2.1"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\DesignStudio"
Name "${PRODUCT}"
OutFile "${OUTPUT}\DesignStudio-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\DesignStudio\App"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"

VIProductVersion "0.2.1.0"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "FileDescription" "DesignStudio setup for Windows x64"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "DesignStudio contributors"

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\DesignStudio.exe"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Smoke
Function .onInit
    SetShellVarContext current
    ${IfNot} ${RunningX64}
        MessageBox MB_ICONSTOP "DesignStudio requires 64-bit Windows."
        SetErrorLevel 2
        Abort
    ${EndIf}
    ReadEnvStr $Smoke "DESIGNSTUDIO_INSTALL_TEST"
FunctionEnd

Section "DesignStudio editor" Main
    SectionIn RO
    ${If} $Smoke != "1"
        IfFileExists "$INSTDIR\DesignStudio.exe" 0 +2
        ExecWait '"$INSTDIR\DesignStudio.exe" --stop'
    ${EndIf}
    SetOutPath "$INSTDIR"
    File /r "${PAYLOAD}\*.*"
    WriteUninstaller "$INSTDIR\Uninstall.exe"
    ${If} $Smoke != "1"
        CreateDirectory "$SMPROGRAMS\DesignStudio"
        CreateShortCut "$SMPROGRAMS\DesignStudio\DesignStudio.lnk" "$INSTDIR\DesignStudio.exe"
        CreateShortCut "$SMPROGRAMS\DesignStudio\Download AI Models.lnk" "$INSTDIR\DesignStudio.exe" "--models"
        WriteRegStr HKCU "${KEY}" "DisplayName" "${PRODUCT}"
        WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
        WriteRegStr HKCU "${KEY}" "Publisher" "DesignStudio"
        WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\DesignStudio.exe"
        WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
        WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
        WriteRegDWORD HKCU "${KEY}" "NoModify" 1
        WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
    ${EndIf}
SectionEnd

Section /o "Desktop shortcut"
    ${If} $Smoke != "1"
        CreateShortCut "$DESKTOP\DesignStudio.lnk" "$INSTDIR\DesignStudio.exe"
    ${EndIf}
SectionEnd

Function un.onInit
    SetShellVarContext current
    ReadEnvStr $Smoke "DESIGNSTUDIO_INSTALL_TEST"
FunctionEnd

Section "Uninstall"
    ExecWait '"$INSTDIR\DesignStudio.exe" --stop'
    ${If} $Smoke != "1"
        Delete "$DESKTOP\DesignStudio.lnk"
        Delete "$SMPROGRAMS\DesignStudio\DesignStudio.lnk"
        Delete "$SMPROGRAMS\DesignStudio\Download AI Models.lnk"
        RMDir "$SMPROGRAMS\DesignStudio"
        DeleteRegKey HKCU "${KEY}"
    ${EndIf}
    Delete "$INSTDIR\DesignStudio.exe"
    Delete "$INSTDIR\Download AI Models.cmd"
    Delete "$INSTDIR\Start Here.txt"
    Delete "$INSTDIR\Uninstall.exe"
    RMDir /r "$INSTDIR\ai"
    RMDir /r "$INSTDIR\api"
    RMDir /r "$INSTDIR\licenses"
    RMDir /r "$INSTDIR\node"
    RMDir /r "$INSTDIR\python"
    RMDir /r "$INSTDIR\scripts"
    RMDir /r "$INSTDIR\web"
    RMDir /r "$INSTDIR\workers"
    RMDir "$INSTDIR"
    ; %LOCALAPPDATA%\DesignStudio\Data is intentionally untouched.
SectionEnd

