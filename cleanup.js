const fs = require('fs');
const path = require('path');

function walkDir(dir, callback) {
  if (dir.includes('node_modules') || dir.includes('.next') || dir.includes('.git')) return;
  fs.readdirSync(dir).forEach(f => {
    let dirPath = path.join(dir, f);
    let isDirectory = fs.statSync(dirPath).isDirectory();
    isDirectory ? walkDir(dirPath, callback) : callback(path.join(dir, f));
  });
}

function processFile(filePath) {
  if (!filePath.endsWith('.ts') && !filePath.endsWith('.tsx')) return;
  if (filePath.includes('notification-handler.ts')) return;

  let content = fs.readFileSync(filePath, 'utf8');
  let originalContent = content;

  // Replace `any` with `unknown`
  // A bit naive, but handles the ones we saw
  content = content.replace(/: any;/g, ': unknown;');
  content = content.replace(/: any =/g, ': unknown =');
  content = content.replace(/output: any/g, 'output: unknown');
  content = content.replace(/\?: any,/g, '?: unknown,');
  content = content.replace(/\): any {/g, '): unknown {');
  content = content.replace(/let output: any;/g, 'let output: unknown;');
  content = content.replace(/let responseData: any;/g, 'let responseData: unknown;');
  content = content.replace(/let value: any;/g, 'let value: unknown;');

  // Remove console.log
  // Regex to match console.log(...) across multiple lines
  // Be careful with nested parentheses.
  // Actually, a simpler way is to match console.log( up to the corresponding closing parenthesis and semicolon.
  let regex = /console\.log\([\s\S]*?\);?/g;
  content = content.replace(regex, '');

  if (content !== originalContent) {
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`Cleaned: ${filePath}`);
  }
}

walkDir(path.join(__dirname, 'functions'), processFile);
walkDir(path.join(__dirname, 'frontend', 'src'), processFile);
