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

  // Pattern 1:
  //        — branch skip`
  //       );
  content = content.replace(/[\s]*— branch skip`[\s]*\);/g, '');

  // Pattern 2:
  //           `
  //           );
  content = content.replace(/[\s]*`[\s]*\);/g, '');

  // Pattern 3:
  //   : "${resolvedPrompt.substring(0, 100)}..."`
  //   );
  content = content.replace(/[\s]*: "\$\{resolvedPrompt\.substring\(0, 100\)\}\.\.\."`[\s]*\);/g, '');

  // Also replace any hanging backticks at the beginning of a line that are orphaned.
  // Actually, we can fix the `try` block error too.
  // wait, the missing `try` in `approve-step.ts`... let's just restore `approve-step.ts` manually.
  
  if (content !== originalContent) {
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`Fixed: ${filePath}`);
  }
}

walkDir(path.join(__dirname, 'functions'), processFile);
walkDir(path.join(__dirname, 'frontend', 'src'), processFile);
