// services/dialog.js
import { exec } from 'child_process';
import { IS_WINDOWS } from '../config.js';

export const openFolderDialog = () => {
  return new Promise((resolve) => {
    let cmd;

    if (IS_WINDOWS) {
      cmd = `powershell -Command "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.ShowNewFolderButton = $true; if ($d.ShowDialog() -eq 'OK') { Write-Host $d.SelectedPath }"`;
    } else {
      cmd = `echo "${process.cwd()}"`;
    }

    exec(cmd, (error, stdout, stderr) => {
      if (error) {
        console.error('Dialog Error:', stderr);
        resolve(null);
      } else {
        resolve(stdout.trim());
      }
    });
  });
};