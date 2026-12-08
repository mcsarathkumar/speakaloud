// A small Rich Text file written by hand, the way Word writes one.
export const RTF = String.raw`{\rtf1\ansi\ansicpg1252\uc1
{\fonttbl{\f0\fswiss Helvetica;}{\f1\froman\fcharset204 Times;}}
{\colortbl;\red255\green0\blue0;}
{\stylesheet{\s0 Normal;}{\s1\outlinelevel0 heading 1;}{\s15 heading 2;}}
{\info{\title Secret title}{\author Nobody}}
{\*\generator Something 1.0;}
{\header A running header\par}{\footer A footer\par}
\pard\s1 First part\par
\pard\s0 Plain, {\b bold} and {\i slanted}.{\footnote A footnote.} {\v hidden words}Caf\'e9 \u8364 ? 5 \emdash  done.\par
{\f1 \'cf\'f0\'e8\'e2\'e5\'f2.}\par
{\pict\pngblip 89504e470d0a}{\object{\*\objdata 0105}}
{\pard{\listtext\bullet\tab}Bullet one\par}
\trowd\intbl Cell A\cell Cell B\cell\row
\pard\s1 Second part\par
\pard See {\field{\*\fldinst HYPERLINK "https://evil.example/"}{\fldrslt the web}}.\line Next line. \{braces\} \\ ok\par
}`
