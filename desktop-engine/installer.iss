; Windows installer. Built in CI: ISCC /DAppVersion=x.y.z.b installer.iss
[Setup]
AppId=app.cursorh.desktop
AppName=CURSORH
AppVersion={#AppVersion}
AppPublisher=The Digital 26 by Maxim
AppPublisherURL=https://www.digital26.online/contact
DefaultDirName={autopf}\CURSORH
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\dist
OutputBaseFilename=CURSORH-Setup
SetupIconFile=assets\cursorh.ico
UninstallDisplayIcon={app}\CURSORH.exe
CloseApplications=no
WizardStyle=modern

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"
Name: startup; Description: "Start CURSORH when I sign in"; Flags: unchecked
Name: public; Description: "Also allow phones on networks Windows marks as Public (less safe)"; Flags: unchecked

[Files]
Source: "target\release\cursorh-engine.exe"; DestDir: "{app}"; DestName: "CURSORH.exe"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\CURSORH"; Filename: "{app}\CURSORH.exe"
Name: "{autodesktop}\CURSORH"; Filename: "{app}\CURSORH.exe"; Tasks: desktopicon
Name: "{autostartup}\CURSORH"; Filename: "{app}\CURSORH.exe"; Tasks: startup

[Run]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=CURSORH"; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=CURSORH dir=in action=allow program=""{app}\CURSORH.exe"" protocol=TCP localport=47832 profile=private,domain"; Flags: runhidden; Tasks: not public
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=CURSORH dir=in action=allow program=""{app}\CURSORH.exe"" protocol=TCP localport=47832 profile=any"; Flags: runhidden; Tasks: public
Filename: "{app}\CURSORH.exe"; Description: "Open CURSORH"; Flags: postinstall nowait runasoriginaluser

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/f /im CURSORH.exe"; Flags: runhidden; RunOnceId: "stop"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=CURSORH"; Flags: runhidden; RunOnceId: "firewall"

[Code]
// Close a running copy first, so updating can replace it.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/f /im CURSORH.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := '';
end;
