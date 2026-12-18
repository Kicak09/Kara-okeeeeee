; Reguła zapory Windows: telefony gości muszą łączyć się z wbudowanym serwerem.
; Dzięki niej po instalacji nie wyskakuje okno "Zezwolić na dostęp?".
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Sala Projekcyjna 35mm"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Sala Projekcyjna 35mm" dir=in action=allow program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" enable=yes profile=private,public protocol=TCP localport=8080-8090'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Sala Projekcyjna 35mm"'
!macroend
