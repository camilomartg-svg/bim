[Setup]
AppId={{5E0C7A3B-2026-4B1D-9F31-A8D6C0B2F0A1}
AppName=nora BIM Manager (Revit 2026)
AppVersion=1.0
DefaultDirName={userappdata}\Autodesk\Revit\Addins\2026
DisableDirPage=yes
DisableProgramGroupPage=yes
OutputDir=.
OutputBaseFilename=Instalador_nora_BIM_Manager_Revit2026
Compression=lzma
SolidCompression=yes
PrivilegesRequired=lowest
UninstallFilesDir={app}\nora_uninstall

[Files]
Source: "C:\Users\DELL\AppData\Roaming\Autodesk\Revit\Addins\2026\AppRVT.addin"; DestDir: "{app}"; Flags: ignoreversion
Source: "C:\Users\DELL\AppData\Roaming\Autodesk\Revit\Addins\2026\AppRVT.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "C:\Users\DELL\AppData\Roaming\Autodesk\Revit\Addins\2026\AppRVT.deps.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "C:\Users\DELL\AppData\Roaming\Autodesk\Revit\Addins\2026\LOGO_NORA_*.png"; DestDir: "{app}"; Flags: ignoreversion
Source: "C:\Users\DELL\AppData\Roaming\Autodesk\Revit\Addins\2026\Microsoft.Web.WebView2.*.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "C:\Users\DELL\AppData\Roaming\Autodesk\Revit\Addins\2026\runtimes\*"; DestDir: "{app}\runtimes"; Flags: ignoreversion recursesubdirs

[Messages]
FinishedHeading=¡Instalación completada!
FinishedLabel=nora BIM Manager se instaló correctamente. Abre Revit 2026 para usarlo.

