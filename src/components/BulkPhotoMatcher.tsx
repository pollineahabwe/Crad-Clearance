import React, { useState, useRef } from 'react';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {
  X,
  Upload,
  FileSpreadsheet,
  FileArchive,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Trash2,
  Check,
  Loader2,
  Image as ImageIcon,
  HelpCircle,
  AlertTriangle,
} from 'lucide-react';
import { Student, BoardingStatus } from '../types.ts';
import { SCHOOL_CLASSES } from '../data.ts';

// Normalize grade class from Excel text
function normalizeGradeClass(input: string): string {
  if (!input) return SCHOOL_CLASSES[0];
  const clean = input.trim().toLowerCase().replace(/\s+/g, ' ');
  
  const sMatch = clean.match(/^(?:s|senior|s\.)\s*([1-6])\s*(a|b|c|arts|science|sciences)?$/);
  if (sMatch) {
    const num = sMatch[1];
    let stream = sMatch[2] || '';
    
    if (stream.includes('arts')) {
      stream = 'Arts';
    } else if (stream.includes('science')) {
      stream = 'Sciences';
    } else {
      stream = stream.toUpperCase();
    }
    
    if (['1', '2', '3', '4'].includes(num)) {
      if (!stream || !['A', 'B', 'C'].includes(stream)) {
        stream = 'A';
      }
      return `S.${num} ${stream}`;
    } else if (['5', '6'].includes(num)) {
      if (!stream || !['Arts', 'Sciences'].includes(stream)) {
        stream = 'Sciences';
      }
      return `S.${num} ${stream}`;
    }
  }
  
  const matched = SCHOOL_CLASSES.find(sc => sc.toLowerCase() === clean);
  if (matched) return matched;
  return SCHOOL_CLASSES[0];
}

interface ZipPhoto {
  name: string; // "1.jpg"
  stem: string; // "1" (trimmed, normalized stem)
  dataUrl: string; // Base64 data URI
}

interface ExcelStudentRow {
  number: string; // Raw input (e.g., "1")
  name: string;
  gradeClass: string;
  gender: 'Male' | 'Female';
  isCleared: boolean;
}

interface MatchCandidate {
  id: string; // Generated id
  excelNumber: string; // Key "1"
  name: string;
  gradeClass: string;
  gender: 'Male' | 'Female';
  isCleared: boolean;
  photoDataUrl?: string; // Assigned Base64
  photoFilename?: string; // e.g. "1.jpg"
}

interface BulkPhotoMatcherProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (newStudents: Student[]) => void;
  existingCount: number;
}

export default function BulkPhotoMatcher({
  isOpen,
  onClose,
  onImport,
  existingCount,
}: BulkPhotoMatcherProps) {
  // Main states
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [statusText, setStatusText] = useState<string>('');
  
  // Results
  const [students, setStudents] = useState<MatchCandidate[]>([]);
  const [photos, setPhotos] = useState<ZipPhoto[]>([]);
  const [activeTab, setActiveTab] = useState<'matched' | 'missing' | 'unmatched'>('matched');

  // Drag and drop helper states
  const [excelDragOver, setExcelDragOver] = useState<boolean>(false);
  const [zipDragOver, setZipDragOver] = useState<boolean>(false);

  // File Input Refs
  const excelInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  // Normalizes a string for matching purposes (cleans whitespace, converts to lowercase)
  const normalizeKey = (str: string): string => {
    return str.toString().trim().toLowerCase().replace(/\s+/g, '');
  };

  const handleExcelDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setExcelDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.name.endsWith('.xlsx') || file.name.endsWith('.xls') || file.name.endsWith('.csv'))) {
      setExcelFile(file);
      setErrorMsg(null);
    } else {
      setErrorMsg('Invalid spreadsheet format. Please upload an Excel (.xlsx, .xls) or CSV file.');
    }
  };

  const handleZipDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setZipDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.name.endsWith('.zip') || file.type.includes('zip'))) {
      setZipFile(file);
      setErrorMsg(null);
    } else {
      setErrorMsg('Invalid archive format. Please upload a ZIP folder containing student photos.');
    }
  };

  // Perform processing
  const startMatching = async () => {
    if (!excelFile || !zipFile) {
      setErrorMsg('Please upload both the student list spreadsheet and the photo ZIP folder.');
      return;
    }

    setIsProcessing(true);
    setErrorMsg(null);
    setStatusText('Reading Excel student spreadsheet...');

    try {
      // 1. Process Excel
      const excelData = await readExcel(excelFile);
      if (excelData.length === 0) {
        throw new Error('No students detected in the spreadsheet. Please check columns and formatting.');
      }

      // 2. Process Zip
      setStatusText('Extracting zipped photos (this might take a few seconds)...');
      const zipPhotos = await readZip(zipFile);

      // 3. Match
      setStatusText('Running matching algorithms...');
      const results: MatchCandidate[] = [];
      const usedPhotoStems = new Set<string>();

      excelData.forEach((row, index) => {
        const normNum = normalizeKey(row.number);
        // Look for corresponding photo stem
        const matchedPhoto = zipPhotos.find(p => normalizeKey(p.stem) === normNum);
        
        const candidate: MatchCandidate = {
          id: `bulk-${Date.now()}-${index}`,
          excelNumber: row.number,
          name: row.name,
          gradeClass: row.gradeClass,
          gender: row.gender,
          isCleared: row.isCleared,
        };

        if (matchedPhoto) {
          candidate.photoDataUrl = matchedPhoto.dataUrl;
          candidate.photoFilename = matchedPhoto.name;
          usedPhotoStems.add(normalizeKey(matchedPhoto.stem));
        }

        results.push(candidate);
      });

      setStudents(results);
      setPhotos(zipPhotos);
      setIsProcessing(false);
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err?.message || 'Failed to match rosters and photos. Verify spreadsheet structure and zip files.');
      setIsProcessing(false);
    }
  };

  // Extract Zip Photos using JSZip
  const readZip = (file: File): Promise<ZipPhoto[]> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const buffer = e.target?.result as ArrayBuffer;
          const zip = await JSZip.loadAsync(buffer);
          const results: ZipPhoto[] = [];

          // Scan through zip keys
          const files = Object.keys(zip.files);
          let index = 0;
          for (const filename of files) {
            const fileEntry = zip.files[filename];
            
            // Ignore directory entries, macOS metadata (e.g., __MACOSX), and non-images
            if (
              fileEntry.dir || 
              filename.includes('__MACOSX') || 
              !(filename.toLowerCase().endsWith('.jpg') || filename.toLowerCase().endsWith('.png') || filename.toLowerCase().endsWith('.jpeg'))
            ) {
              continue;
            }

            index++;
            setStatusText(`Processing photo ZIP archive (${index}/${files.length})...`);
            
            // Convert file to Base64
            const base64Data = await fileEntry.async('base64');
            const mimeType = filename.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
            const dataUrl = `data:${mimeType};base64,${base64Data}`;

            // Clean stem (extract file name without extension)
            const baseName = filename.split('/').pop() || '';
            const lastDotIdx = baseName.lastIndexOf('.');
            const stem = lastDotIdx !== -1 ? baseName.substring(0, lastDotIdx) : baseName;

            results.push({
              name: baseName,
              stem: stem.trim(),
              dataUrl
            });
          }
          resolve(results);
        } catch (err) {
          reject(new Error('Zip format corrupted or unsupported. Ensure files inside are valid images.'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read photo ZIP file.'));
      reader.readAsArrayBuffer(file);
    });
  };

  // Parse Excel spreadsheet using XLSX library
  const readExcel = (file: File): Promise<ExcelStudentRow[]> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target?.result as ArrayBuffer);
          const workbook = XLSX.read(data, { type: 'array' });
          if (!workbook.SheetNames.length) {
            throw new Error('Empty spreadsheet Workbook');
          }
          const worksheet = workbook.Sheets[workbook.SheetNames[0]];
          const sheetArr = XLSX.utils.sheet_to_json(worksheet, { header: 1 }) as any[][];

          if (sheetArr.length === 0) {
            reject(new Error('Spreadsheet has no readable data on first sheet.'));
            return;
          }

          // Column finder
          let numberIdx = -1;
          let nameIdx = -1;
          let classIdx = -1;
          let genderIdx = -1;
          let statusIdx = -1;

          // Check first 3 rows for potential header row
          let headerRowIdx = 0;
          for (let r = 0; r < Math.min(3, sheetArr.length); r++) {
            const row = sheetArr[r];
            const isHeader = row.some(cell => {
              if (typeof cell !== 'string') return false;
              const cl = cell.toLowerCase().trim();
              return cl.includes('name') || cl.includes('num') || cl.includes('id') || cl.includes('class') || cl.includes('gender') || cl.includes('sex') || cl.includes('status');
            });
            if (isHeader) {
              headerRowIdx = r;
              break;
            }
          }

          // Gather indices from header row
          const header = sheetArr[headerRowIdx];
          header.forEach((cell, idx) => {
            if (typeof cell !== 'string') return;
            const cl = cell.toLowerCase().trim();
            if (cl === 'number' || cl === 'no' || cl === 'id' || cl === 'num' || cl === 'admin' || cl === 'serial' || cl === 'code') {
              numberIdx = idx;
            } else if (cl.includes('name') || cl.includes('student')) {
              nameIdx = idx;
            } else if (cl.includes('class') || cl.includes('grade') || cl.includes('form') || cl.includes('stream')) {
              classIdx = idx;
            } else if (cl.includes('gender') || cl.includes('sex')) {
              genderIdx = idx;
            } else if (cl.includes('status') || cl.includes('clear') || cl.includes('state') || cl.includes('active')) {
              statusIdx = idx;
            }
          });

          // Fallbacks if no header names matched
          if (numberIdx === -1) numberIdx = 0;
          if (nameIdx === -1) nameIdx = 1;
          if (classIdx === -1) classIdx = 2;
          if (genderIdx === -1) genderIdx = 3;
          if (statusIdx === -1) statusIdx = 4;

          const parsedRows: ExcelStudentRow[] = [];
          
          // Skip the header row
          const startIdx = headerRowIdx + 1;
          for (let i = startIdx; i < sheetArr.length; i++) {
            const row = sheetArr[i];
            
            // Skip empty rows or rows missing a name
            if (!row || row.length === 0 || !row[nameIdx]) continue;

            const name = String(row[nameIdx]).trim();
            if (!name) continue;

            // Gather and clean values
            const number = row[numberIdx] !== undefined ? String(row[numberIdx]).trim() : `B-${existingCount + parsedRows.length + 1}`;
            const clsRaw = row[classIdx] !== undefined ? String(row[classIdx]).trim() : 'S.1 A';
            const gradeClass = normalizeGradeClass(clsRaw);

            // Gender cleaning
            let gender: 'Male' | 'Female' = 'Male';
            if (row[genderIdx]) {
              const genStr = String(row[genderIdx]).trim().toLowerCase();
              if (genStr === 'female' || genStr === 'f') {
                gender = 'Female';
              }
            } else {
              // regex fallback
              const femalePatterns = /\b(sarah|chipo|fatima|priya|aminata|mercy|tendai|rachel|racheal|reachel|rachele|mary|maria|marie|mariam|mariama|jane|grace|joyce|esther|ruth|doris|alice|beatrice|florence|rose|agnes|helen|evelyn|margaret|anne|anna|lucy|milly|clara|fiona|irene|gloria|winifred|judith|lillian|patricia|hannah|sharon|naomi|rebecca|miriam|tabitha|deborah|priscilla|phoebe|lydia|peace|hope|charity|faith|joy|providence|patience|comfort|blessing|vicky|victoria|elizabeth|edith|damaris|lynda|linda|brenda|shiela|sheila|tracy|stella|anitah|anita|dorcus|diana|daisy|jackline|jacqueline|daphine|daphne|peninah|proscoviya|proscovia|mrs|miss|lady|female|queen|hadassah|abigail|sandra|favour|loice|milika|naiga|nakato|babirye|namubiru|nankya|najjuma|nakanwagi|nakazibwe|namaganda|nsubuga|nanfuka|namutebi|nambi|nakasi|namara|natukunda|tumusiime|kemigisha|atukwatse|ankunda|kyomugisha|arinda|karungi|kabasinguzi|atwooki|abwooli|katusiime|asimwe|asiimwe|mbabazi|akiteng|amaro|apio|aceng|atyo|akello|awor|aber|anena|alomol|akurut|asijo|adong|alanyo|amit|akoli|among|amulen|aspen|rehema|hadija|fatuma|asha|zara|halima|shifa|mariana|zahra|layla|amina|yasmin|safia|zainab|khadija|rukayah|nuru|muna|warda|nadia|fatma|leila)\b/i;
              if (femalePatterns.test(name.toLowerCase())) {
                gender = 'Female';
              }
            }

            // Status cleaning
            let isCleared = false;
            if (row[statusIdx] !== undefined) {
              const statStr = String(row[statusIdx]).trim().toLowerCase();
              isCleared = statStr.includes('clear') || statStr === 'yes' || statStr === 'true' || statStr === '1' || statStr === 'cleared';
            } else {
              // Default to holding/uncleared state for maximum compliance oversight
              isCleared = false;
            }

            parsedRows.push({
              number,
              name,
              gradeClass,
              gender,
              isCleared
            });
          }

          resolve(parsedRows);
        } catch (err) {
          reject(new Error('Excel format invalid. Please upload a standard xlsx sheet file.'));
        }
      };
      reader.onerror = () => reject(new Error('Error reading Excel spreadsheet.'));
      reader.readAsArrayBuffer(file);
    });
  };

  // Reset Matches
  const handleReset = () => {
    setExcelFile(null);
    setZipFile(null);
    setStudents([]);
    setPhotos([]);
    setErrorMsg(null);
    if (excelInputRef.current) excelInputRef.current.value = '';
    if (zipInputRef.current) zipInputRef.current.value = '';
  };

  // Tab calculations
  const matchedStudents = students.filter(s => !!s.photoDataUrl);
  const missingStudents = students.filter(s => !s.photoDataUrl);
  
  // Find photos in ZIP that are not matched to any active candidate
  const matchedPhotoNames = new Set(matchedStudents.map(m => m.photoFilename));
  const unmatchedPhotos = photos.filter(p => !matchedPhotoNames.has(p.name));

  // Manual Correction: Assign an unmatched photo to a missing student
  const assignPhoto = (studentId: string, photo: ZipPhoto) => {
    setStudents(prev => prev.map(s => {
      if (s.id === studentId) {
        return {
          ...s,
          photoDataUrl: photo.dataUrl,
          photoFilename: photo.name
        };
      }
      return s;
    }));
  };

  // Manual Correction: Remove photo assignment
  const removePhoto = (studentId: string) => {
    setStudents(prev => prev.map(s => {
      if (s.id === studentId) {
        return {
          ...s,
          photoDataUrl: undefined,
          photoFilename: undefined
        };
      }
      return s;
    }));
  };

  // Manual Correction: Hand-upload a single photo for a student
  const handleLocalPhotoUpload = (studentId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const b64 = e.target?.result as string;
      setStudents(prev => prev.map(s => {
        if (s.id === studentId) {
          return {
            ...s,
            photoDataUrl: b64,
            photoFilename: file.name
          };
        }
        return s;
      }));
    };
    reader.readAsDataURL(file);
  };

  // Perform Final Save And Sync
  const handleSaveAll = () => {
    if (students.length === 0) return;

    const formattedList: Student[] = students.map((c, index) => {
      const today = new Date().toISOString().split('T')[0];
      return {
        id: `stud-bulk-${Date.now()}-${index}`,
        adminNo: c.excelNumber,
        name: c.name,
        gender: c.gender,
        gradeClass: c.gradeClass,
        boardingStatus: 'Boarder', // default fallback
        isCleared: c.isCleared,
        gateClearanceDate: c.isCleared ? today : undefined,
        mealsClearanceDate: c.isCleared ? today : undefined,
        remarks: 'Batch imported via Bulk Spreadsheet & Photo Matcher.',
        photo: c.photoDataUrl // base64 photo
      };
    });

    onImport(formattedList);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden shadow-2xl relative">
        
        {/* MODAL HEADER */}
        <div className="px-6 py-4 border-b border-slate-800 flex justify-between items-center bg-slate-950">
          <div>
            <h2 className="text-sm font-black uppercase tracking-wider text-slate-100 flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              Numeric Bulk Spreadsheet &amp; Photo ZIP Matcher
            </h2>
            <p className="text-[10px] text-slate-400 mt-1">
              Upload Excel rosters and zipped student photos to automatically associate them using the Excel Number column.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1 px-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-slate-100 bg-slate-900 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* WORKSPACE AREA */}
        <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-6 bg-slate-900">
          
          {/* STEP 1: UPLOAD STATE */}
          {students.length === 0 && (
            <div className="flex flex-col gap-6 max-w-3xl mx-auto w-full py-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                
                {/* EXCEL CARD */}
                <div
                  onDragOver={(e) => { e.preventDefault(); setExcelDragOver(true); }}
                  onDragLeave={() => setExcelDragOver(false)}
                  onDrop={handleExcelDrop}
                  onClick={() => excelInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-150 relative ${
                    excelFile 
                      ? 'border-emerald-500/80 bg-emerald-950/10' 
                      : excelDragOver 
                        ? 'border-indigo-400 bg-slate-800/40' 
                        : 'border-slate-800 bg-slate-950/40 hover:border-slate-700 hover:bg-slate-950/60'
                  }`}
                >
                  <input
                    type="file"
                    ref={excelInputRef}
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) setExcelFile(file);
                    }}
                  />
                  <FileSpreadsheet className={`w-12 h-12 mb-4 ${excelFile ? 'text-emerald-400' : 'text-slate-500'}`} />
                  <span className="text-xs font-black uppercase tracking-wider text-slate-200">
                    {excelFile ? 'Roster Sheet Loaded' : 'Upload Student Spreadsheet'}
                  </span>
                  <p className="text-[10px] text-slate-400 mt-2 max-w-xs leading-relaxed">
                    Select or drag &amp; drop your student roster file (<strong className="text-slate-300 font-mono">.xlsx, .xls, .csv</strong>)
                  </p>
                  
                  {excelFile && (
                    <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-[10px] font-semibold bg-emerald-900/35 border border-emerald-800/60 text-emerald-300 py-1 px-2.5 rounded-md">
                      <span className="truncate">{excelFile.name}</span>
                      <span className="shrink-0 font-mono">{(excelFile.size / 1024).toFixed(1)} KB</span>
                    </div>
                  )}
                </div>

                {/* ZIP CARD */}
                <div
                  onDragOver={(e) => { e.preventDefault(); setZipDragOver(true); }}
                  onDragLeave={() => setZipDragOver(false)}
                  onDrop={handleZipDrop}
                  onClick={() => zipInputRef.current?.click()}
                  className={`border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-150 relative ${
                    zipFile 
                      ? 'border-emerald-500/80 bg-emerald-950/10' 
                      : zipDragOver 
                        ? 'border-indigo-400 bg-slate-800/40' 
                        : 'border-slate-800 bg-slate-950/40 hover:border-slate-700 hover:bg-slate-950/60'
                  }`}
                >
                  <input
                    type="file"
                    ref={zipInputRef}
                    accept=".zip"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) setZipFile(file);
                    }}
                  />
                  <FileArchive className={`w-12 h-12 mb-4 ${zipFile ? 'text-emerald-400' : 'text-slate-500'}`} />
                  <span className="text-xs font-black uppercase tracking-wider text-slate-200">
                    {zipFile ? 'Photo ZIP Loaded' : 'Upload Photos ZIP Folder'}
                  </span>
                  <p className="text-[10px] text-slate-400 mt-2 max-w-xs leading-relaxed">
                    Select or drag &amp; drop ZIP folder, structured with files named by matching student numbers. (<strong className="text-slate-300 font-mono">e.g. 1.jpg, 2.png</strong>)
                  </p>
                  
                  {zipFile && (
                    <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-[10px] font-semibold bg-emerald-900/35 border border-emerald-800/60 text-emerald-300 py-1 px-2.5 rounded-md">
                      <span className="truncate">{zipFile.name}</span>
                      <span className="shrink-0 font-mono">{(zipFile.size / (1024 * 1024)).toFixed(1)} MB</span>
                    </div>
                  )}
                </div>

              </div>

              {/* TUTORIAL INFO */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex gap-3 text-[11px] leading-relaxed text-slate-300">
                <AlertCircle className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
                <div className="flex-1 flex flex-col gap-1">
                  <span className="font-sans font-bold uppercase tracking-wider text-indigo-300 text-[10px]">How Bulk Auto-Matching Works:</span>
                  <p>
                    Ensure your Excel spreadsheet has a column capturing student sequences (e.g., <strong className="text-slate-100">"1", "2"</strong>, etc. or <strong className="text-slate-100">"ADM-2026-004"</strong>). Store student pictures directly in a ZIP file using matched filenames: e.g. <strong className="text-slate-100 font-mono">"1.jpg"</strong>, <strong className="text-slate-100 font-mono">"2.png"</strong>. The system ignores file extensions, cases, and spacing issues dynamically!
                  </p>
                </div>
              </div>

              {/* TRIGGER PROCESS COMPONENT */}
              <div className="flex flex-col gap-3 items-center justify-center mt-4">
                {isProcessing ? (
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
                    <span className="text-xs font-bold text-slate-400 font-mono animate-pulse">{statusText}</span>
                  </div>
                ) : (
                  <div className="flex gap-3">
                    <button
                      type="button"
                      disabled={!excelFile && !zipFile}
                      onClick={handleReset}
                      className="px-4 py-2 hover:bg-slate-850 text-slate-400 border border-slate-800 hover:border-slate-700 uppercase tracking-widest font-black text-[10px] rounded-lg cursor-pointer transition-all disabled:opacity-40"
                    >
                      Clear Uploads
                    </button>
                    <button
                      type="button"
                      onClick={startMatching}
                      className="px-6 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black uppercase text-[10px] tracking-widest rounded-lg transition-all shadow-md  cursor-pointer"
                    >
                      Generate Matches
                    </button>
                  </div>
                )}

                {errorMsg && (
                  <p className="text-xs font-semibold text-rose-400 bg-rose-950/20 py-2.5 px-4 rounded-lg border border-rose-900/40 text-center max-w-lg mt-3">
                    {errorMsg}
                  </p>
                )}
              </div>

            </div>
          )}

          {/* STEP 2: RESULTS PREVIEW & CORRECTION */}
          {students.length > 0 && (
            <div className="space-y-6 flex-1 flex flex-col overflow-hidden h-full">
              
              {/* BENTO STATS SUMMARY */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-slate-950 p-4 border border-slate-800 rounded-xl">
                <div className="p-3 bg-slate-900 border border-slate-800/50 rounded-lg">
                  <span className="text-[9px] font-bold text-slate-500 uppercase font-mono tracking-wider">Excel Records</span>
                  <div className="text-xl font-black text-slate-200 mt-1">{students.length} Students</div>
                </div>
                <div className="p-3 bg-emerald-950/20 border border-emerald-900/20 rounded-lg">
                  <span className="text-[9px] font-bold text-emerald-400 uppercase font-mono tracking-wider">Matched Photos</span>
                  <div className="text-xl font-black text-emerald-300 mt-1 flex items-baseline gap-1.5">
                    {matchedStudents.length}
                    <span className="text-xs text-slate-500 font-bold">({((matchedStudents.length / students.length) * 100).toFixed(0)}%)</span>
                  </div>
                </div>
                <div className="p-3 bg-rose-950/15 border border-rose-950/30 rounded-lg">
                  <span className="text-[9px] font-bold text-rose-400 uppercase font-mono tracking-wider">Missing Photos</span>
                  <div className="text-xl font-black text-rose-300 mt-1">{missingStudents.length} Students</div>
                </div>
                <div className="p-3 bg-indigo-950/15 border border-indigo-950/30 rounded-lg">
                  <span className="text-[9px] font-bold text-indigo-400 uppercase font-mono tracking-wider">Unmatched ZIP Photos</span>
                  <div className="text-xl font-black text-indigo-300 mt-1">{unmatchedPhotos.length} Images</div>
                </div>
              </div>

              {/* RE-UPLOAD / CLEAR BUTTON IN PREVIEW MODE */}
              <div className="flex justify-between items-center bg-slate-950 p-2 border border-slate-800 rounded-xl px-4 shrink-0">
                <div className="flex gap-2">
                  <button
                    onClick={() => setActiveTab('matched')}
                    className={`px-3.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all ${
                      activeTab === 'matched' 
                        ? 'bg-emerald-600 text-white shadow-md' 
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Matched ({matchedStudents.length})
                  </button>
                  <button
                    onClick={() => setActiveTab('missing')}
                    className={`px-3.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all ${
                      activeTab === 'missing' 
                        ? 'bg-rose-600 text-white shadow-md' 
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Missing Photos ({missingStudents.length})
                  </button>
                  <button
                    onClick={() => setActiveTab('unmatched')}
                    className={`px-3.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider cursor-pointer transition-all ${
                      activeTab === 'unmatched' 
                        ? 'bg-indigo-600 text-white shadow-md' 
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Unmatched Photos ({unmatchedPhotos.length})
                  </button>
                </div>
                
                <button
                  onClick={handleReset}
                  className="px-3 py-1 bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700 transition-all rounded-lg font-black uppercase tracking-wider text-[9px] cursor-pointer"
                >
                  Clear and Start Over
                </button>
              </div>

              {/* ACTIVE TAB DISPLAY GRID */}
              <div className="flex-1 overflow-y-auto">
                
                {/* MATCHED STUDENTS VIEW */}
                {activeTab === 'matched' && (
                  matchedStudents.length === 0 ? (
                    <div className="text-center p-12 border border-slate-800 border-dashed rounded-xl py-20">
                      <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto opacity-60 mb-3" />
                      <span className="text-xs font-black uppercase text-slate-400">Zero matches parsed</span>
                      <p className="text-[10px] text-slate-500 mt-2">Check if your Excel numbers match your ZIP photograph names exactly!</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                      {matchedStudents.map((curr) => (
                        <div key={curr.id} className="bg-slate-950 border border-slate-800 hover:border-slate-700/80 rounded-xl p-3 flex gap-3 relative group select-none transition-all">
                          {/* Image block */}
                          <div className="w-16 h-20 bg-slate-900 border border-slate-800 rounded-lg overflow-hidden shrink-0 flex items-center justify-center relative">
                            {curr.photoDataUrl && (
                              <img src={curr.photoDataUrl} alt={curr.name} className="w-full h-full object-cover" />
                            )}
                          </div>
                          
                          {/* Student basic info */}
                          <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                            <div>
                              <div className="flex justify-between items-start gap-1">
                                <h4 className="text-xs font-black text-slate-200 uppercase truncate leading-snug">{curr.name}</h4>
                                <span className="text-[8px] font-mono font-black text-emerald-400 bg-emerald-950/50 border border-emerald-900/60 px-1 rounded">
                                  #{curr.excelNumber}
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-400 mt-1 font-semibold">{curr.gradeClass} • {curr.gender}</p>
                              <span className={`inline-block mt-2 text-[8px] font-black uppercase px-2 py-0.5 rounded ${
                                curr.isCleared 
                                  ? 'bg-emerald-950/40 text-emerald-400 border border-emerald-900/30' 
                                  : 'bg-amber-950/40 text-amber-500 border border-amber-900/30'
                              }`}>
                                {curr.isCleared ? 'Cleared' : 'Clearance Hold'}
                              </span>
                            </div>
                            
                            {/* Actions block */}
                            <div className="flex justify-between items-center text-[9px] text-slate-500 mt-2 border-t border-slate-900 pt-1.5 font-mono">
                              <span className="truncate max-w-[100px]" title={curr.photoFilename}>{curr.photoFilename}</span>
                              <button
                                onClick={() => removePhoto(curr.id)}
                                className="text-rose-400 hover:text-rose-300 p-1 rounded hover:bg-rose-950/20 cursor-pointer"
                                title="Unmatch photo"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}

                {/* MISSING PHOTOS VIEW */}
                {activeTab === 'missing' && (
                  missingStudents.length === 0 ? (
                    <div className="text-center p-12 bg-emerald-950/10 border border-emerald-800/40 rounded-xl py-20 flex flex-col items-center justify-center">
                      <CheckCircle2 className="w-10 h-10 text-emerald-400 mb-3" />
                      <span className="text-xs font-black uppercase text-emerald-300">Perfect match! All Students Cleared with Photos</span>
                      <p className="text-[10px] text-slate-400 mt-1.5">No missing photos identified. Roster ready to build in database.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                      {missingStudents.map((curr) => (
                        <div key={curr.id} className="bg-slate-950 border border-slate-850 hover:border-slate-800 rounded-xl p-3 flex flex-col justify-between gap-3 relative select-none">
                          <div className="flex gap-3 min-w-0">
                            {/* Empty image block with manual uploader click */}
                            <label className="w-16 h-20 bg-slate-900 border border-slate-800/80 rounded-lg hover:border-slate-700/80 flex flex-col items-center justify-center text-slate-500 hover:text-slate-350 cursor-pointer transition-colors relative group overflow-hidden">
                              <input 
                                type="file" 
                                accept="image/png, image/jpeg" 
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) handleLocalPhotoUpload(curr.id, file);
                                }}
                              />
                              <ImageIcon className="w-6 h-6 transform group-hover:scale-110 transition-transform" />
                              <span className="text-[7px] font-sans font-black tracking-wider uppercase mt-1 leading-none text-center">Add Photo</span>
                            </label>

                            {/* Info */}
                            <div className="flex-1 min-w-0">
                              <div className="flex justify-between items-start gap-1">
                                <h4 className="text-xs font-black text-slate-200 uppercase truncate leading-none mt-1">{curr.name}</h4>
                                <span className="text-[8px] font-mono font-black text-rose-400 bg-rose-950/40 border border-rose-900/50 px-1 rounded">
                                  #{curr.excelNumber}
                                </span>
                              </div>
                              <p className="text-[10px] text-slate-400 mt-1.5 font-semibold leading-none">{curr.gradeClass} • {curr.gender}</p>
                              
                              <p className="text-[9px] text-rose-400/80 italic mt-3 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0" /> No image matched
                              </p>
                            </div>
                          </div>

                          {/* Interactive Match Dropper */}
                          {unmatchedPhotos.length > 0 ? (
                            <div className="border-t border-slate-900 pt-2 flex items-center justify-between gap-1">
                              <span className="text-[8px] font-bold text-slate-500 uppercase font-mono tracking-wider shrink-0">Pair with:</span>
                              <select 
                                className="flex-1 max-w-[200px] bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[10px] text-slate-300 font-mono outline-none cursor-pointer focus:border-indigo-500"
                                onChange={(e) => {
                                  if (e.target.value) {
                                    const match = unmatchedPhotos.find(p => p.name === e.target.value);
                                    if (match) assignPhoto(curr.id, match);
                                  }
                                }}
                                defaultValue=""
                              >
                                <option value="" disabled>-- Choose Unmatched Photo --</option>
                                {unmatchedPhotos.map(p => (
                                  <option key={p.name} value={p.name}>{p.name} (Stem: {p.stem})</option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <div className="text-[8px] text-slate-600 border-t border-slate-900 pt-2 font-mono italic text-center leading-none">
                              No unmatched photos left in Zip folder. Please upload a picture manually.
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )
                )}

                {/* UNMATCHED PHOTOS VIEW */}
                {activeTab === 'unmatched' && (
                  unmatchedPhotos.length === 0 ? (
                    <div className="text-center p-12 bg-emerald-950/10 border border-emerald-800/40 rounded-xl py-20 flex flex-col items-center justify-center">
                      <CheckCircle2 className="w-10 h-10 text-emerald-400 mb-3" />
                      <span className="text-xs font-black uppercase text-emerald-300">Perfect utilization! All Images matched</span>
                      <p className="text-[10px] text-slate-400 mt-1.5">No spare photos detected in ZIP folder.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-4">
                      {unmatchedPhotos.map((photo) => (
                        <div key={photo.name} className="bg-slate-950 border border-slate-800 hover:border-slate-700 p-2 rounded-xl flex flex-col justify-between gap-2 transition-all">
                          <div className="aspect-[3/4] bg-slate-900 rounded-lg overflow-hidden border border-slate-850 relative group">
                            <img src={photo.dataUrl} alt={photo.name} className="w-full h-full object-cover" />
                          </div>
                          
                          <div className="space-y-1">
                            <span className="text-[9px] font-mono leading-tight font-bold text-slate-400 block truncate" title={photo.name}>
                              {photo.name}
                            </span>
                          </div>

                          {/* Quick Mapping Dropdown */}
                          {missingStudents.length > 0 ? (
                            <select 
                              className="w-full bg-slate-900 border border-slate-800 rounded px-1.5 py-1 text-[9px] text-slate-300 outline-none cursor-pointer focus:border-indigo-500"
                              onChange={(e) => {
                                if (e.target.value) {
                                  assignPhoto(e.target.value, photo);
                                }
                              }}
                              defaultValue=""
                            >
                              <option value="" disabled>Assign to...</option>
                              {missingStudents.map(ms => (
                                <option key={ms.id} value={ms.id}>
                                  #{ms.excelNumber} - {ms.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[8px] text-slate-600 block text-center italic font-mono">No students missing photos</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )
                )}

              </div>

            </div>
          )}

        </div>

        {/* MODAL FOOTER */}
        <div className="px-6 py-4 border-t border-slate-800 bg-slate-950 flex justify-between items-center shrink-0">
          <span className="text-[10px] text-slate-500 font-mono">
            Powered by SheetJS Spreadsheet SDK &amp; JSZip Engine
          </span>
          <div className="flex gap-2.5">
            <button
              onClick={onClose}
              className="px-4 py-2 hover:bg-slate-800 text-slate-400 hover:text-slate-200 uppercase tracking-widest font-black text-[10px] rounded-lg border border-slate-800 hover:border-slate-700 cursor-pointer transition-all"
            >
              Cancel
            </button>
            
            {students.length > 0 && (
              <button
                onClick={handleSaveAll}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black uppercase text-[10px] tracking-widest rounded-lg transition-all shadow-md cursor-pointer flex items-center gap-1.5"
              >
                Save and Import ({students.length})
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
