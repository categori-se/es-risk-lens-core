// Presentation only: use already supplied metadata, never read or rename an
// original. A readable label does not establish a source title or permission.
const text=value=>typeof value==='string'&&value.length<=2048&&!/[\x00-\x1f\x7f]/u.test(value)?value.trim():'';
const filePattern=/\.(?:pdf|html?|json|txt|xml|csv|docx?|xlsx?|pptx?|rtf|odt|ods|odp|zip|7z|gz|png|jpe?g|tiff?|kml|kmz|geojson|gpkg)$/iu;
const basename=value=>text(value).split(/[\\/]/u).at(-1)||'';
const opaque=value=>/^(?:(?:document|artifact|report|capture)[_-])?(?:[a-f0-9]{24,128}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\.[a-z0-9]{1,12})?$/iu.test(text(value));
const readable=value=>text(value)&&!opaque(value)?text(value):'';
const generatedFilename=value=>opaque(value)||/(?:\s--\s|[_-])[a-f0-9]{10,128}(?:\.[a-z0-9]{1,12})?$/iu.test(text(value));
const observed=(metadata,name)=>metadata.documentMetadata?.[name]?.status==='observed_unreviewed'?text(metadata.documentMetadata[name].value):'';
const mediaType=record=>text(record.original?.content_type||record.original?.mediaType||record.content_type||record.mediaType||record.mime_type).split(';')[0].trim().toLowerCase();
const metadataFor=record=>({...record.original_metadata,...record.provenance,...record.source_metadata});

// Capture provenance and file format are independent. Corpus captures include
// PDFs as well as pages; neither a .html name nor a source URL proves capture.
export function documentCapturePresentation(record={}){
  const metadata=metadataFor(record),typed=metadata.documentMetadata;
  const origins=[record.receivedVia,record.received_via,metadata.receivedVia,metadata.received_via,record.intakeMetadata?.receivedVia,record.metadata?.receivedVia].map(text);
  const sources=[record.source,metadata.source,record.capture,metadata.capture];
  const methods=sources.map(source=>text(source?.method));
  const capturedByOrigin=origins.some(value=>['web_capture','pdf_url'].includes(value));
  const capturedByMethod=methods.some(value=>['http-html-original','http-original'].includes(value));
  const capturedByObservation=typed?.source_url?.status==='observed_unreviewed'&&typed.source_url.basis==='capture_final_url';
  if(!capturedByOrigin&&!capturedByMethod&&!capturedByObservation)return {captureKind:null,captureLabel:'',captureBasis:null};
  const type=mediaType(record),kind=observed(metadata,'file_kind');
  // An explicit response media type takes precedence over an earlier intake
  // route or filename. Only typed observations fill an absent media type.
  const pdf=type==='application/pdf'||!type&&(kind==='pdf'||!kind&&origins.includes('pdf_url'));
  const html=['text/html','application/xhtml+xml'].includes(type)||!type&&(kind==='html'||!kind&&methods.includes('http-html-original'));
  return {captureKind:pdf?'captured_pdf':html?'web_capture':'captured_file',captureLabel:pdf?'Captured PDF':html?'Web capture':'Captured file',captureBasis:capturedByOrigin?'recorded_capture_origin':capturedByMethod?'recorded_capture_method':'typed_capture_observation'};
}

function generatedCaptureFilename(title){
  const stem=text(title).normalize('NFC').replace(filePattern,'').replace(/[\\/:*?"<>|]/gu,' ').replace(/\s+/gu,' ').replace(/^[ .]+|[ .]+$/gu,'');
  return Array.from(stem||'Web capture').slice(0,175).join('').trimEnd()+'.html';
}

function sourceFilename(record,metadata){
  for(const value of [record.source_url,record.sourceUrl,metadata.sourceUrl,metadata.source_url,metadata.finalUrl,metadata.requestedUrl]){
    try{
      const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)continue;
      for(const key of ['filename','fileName','file','name','id']){
        const name=basename(url.searchParams.get(key));if(filePattern.test(name)&&!opaque(name))return name;
      }
      const name=basename(decodeURIComponent(url.pathname.split('/').at(-1)||''));
      if(filePattern.test(name)&&!opaque(name))return name;
    }catch{}
  }
  return '';
}

function format(record,filename){
  const type=mediaType(record);
  if(type==='application/pdf')return 'PDF';
  if(['text/html','application/xhtml+xml'].includes(type))return 'HTML';
  if(type==='application/json')return 'JSON';
  if(type.startsWith('image/'))return 'Image';
  if(type.startsWith('text/'))return 'Text';
  const typedKind=observed(metadataFor(record),'file_kind');
  if(!type&&['pdf','html','json'].includes(typedKind))return typedKind.toUpperCase();
  const ext=/\.([a-z0-9]+)$/iu.exec(filename||text(record.filename)||text(record.name))?.[1];
  return ext?ext.toUpperCase():readable(record.type)||'Document';
}

export function documentFileDisplay(record={}){
  const metadata=metadataFor(record),capture=documentCapturePresentation(record);
  const originalFilename=[metadata.source_filename,metadata.original_filename,metadata.originalFilename,metadata.sourceFilename,record.original_filename,record.originalFilename,record.original?.original_filename,record.original?.filename,observed(metadata,'original_filename')].map(text).find(Boolean)||'';
  const urlFilename=sourceFilename(record,metadata);
  const registeredFilename=text(record.filename)||text(record.name);
  const registeredName=generatedFilename(registeredFilename)?'':readable(registeredFilename);
  const preferred=readable(metadata.preferred_filename)||(metadata.documentMetadata?.preferred_filename?.status==='display_name_only'?readable(metadata.documentMetadata.preferred_filename.value):'');
  const title=[record.title,metadata.title,observed(metadata,'cover_title'),observed(metadata,'portal_title')].map(readable).find(Boolean)
    ||readable(originalFilename)||urlFilename||registeredName||preferred||readable(metadata.intakeLabel);
  const formatLabel=format(record,originalFilename||urlFilename||registeredFilename);
  const displayTitle=title||(formatLabel==='Document'?'Document record':formatLabel+' document');
  const suppliedFilename=readable(originalFilename)||urlFilename||registeredName||'';
  const displayFilenameGenerated=capture.captureKind==='web_capture'&&!readable(originalFilename)&&!urlFilename&&!filePattern.test(registeredName);
  const filename=displayFilenameGenerated?generatedCaptureFilename(preferred||displayTitle):suppliedFilename;
  const filenameBasis=readable(originalFilename)?'original_filename':displayFilenameGenerated?'generated_capture_display':urlFilename?'source_url_filename':suppliedFilename?'registered_filename':'unknown';
  const filenameNote=capture.captureKind==='web_capture'?(displayFilenameGenerated?'Web capture · generated display filename':urlFilename&&!originalFilename?'Web capture · filename from captured source URL':'Web capture')
    :[capture.captureLabel,originalFilename?'':urlFilename?'Filename from captured source URL; original filename not recorded':'Original filename not recorded'].filter(Boolean).join(' · ');
  return {title:displayTitle,filename,filenameBasis,formatLabel,...capture,displayFilenameGenerated,originalFilename:originalFilename||null,
    originalFilenameLabel:originalFilename||(capture.captureKind==='web_capture'?'Web capture':'Not recorded'),
    sourceUrlFilename:urlFilename||null,storedFilename:registeredFilename||null,
    filenameNote};
}

export const documentDisplayName=record=>documentFileDisplay(record).title;
