#!/bin/sh
# gas/ の .gs を1つの gas-1file/Code.gs にまとめる
cd "$(dirname "$0")/.." || exit 1
{
  echo "/**"
  echo " * 家庭学習エージェント：GASのコードを1つにまとめたファイル"
  echo " * Apps Script の「コード.gs」にこれを丸ごと貼り付けるだけで動きます（gas/ の15ファイルと同じ中身）"
  echo " * gas/ のファイルを直したら、tools/make-1file.sh で作り直してください"
  echo " */"
  for f in Config Sheets Claude Units Grading Daily Extra Points Masu Textbook Cards Content Home Menu Api; do
    echo; echo "// ===================================================================="
    echo "// $f.gs"
    echo "// ===================================================================="
    cat "gas/$f.gs"
  done
} > gas-1file/Code.gs
cp gas/appsscript.json gas-1file/
echo "gas-1file/Code.gs を作りました"
