// Presentation only: use already supplied metadata, never read or rename an
// original. A readable label does not establish a source title or permission.
const text=value=>typeof value==='string'&&value.length<=2048&&!/[\x00-\x1f\x7f]/u.test(value)?value.trim():'';
const filePattern=/\.(?:pdf|html?|json|txt|xml|csv|docx?|xlsx?|pptx?|rtf|odt|ods|odp|zip|7z|gz|png|jpe?g|tiff?|kml|kmz|geojson|gpkg)$/iu;
const basename=value=>text(value).split(/[\\/]/u).at(-1)||'';
const opaque=value=>/^(?:(?:document|artifact|report|capture)[_-])?(?:[a-f0-9]{24,128}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\.[a-z0-9]{1,12})?$/iu.test(text(value));
const readable=value=>text(value)&&!opaque(value)?text(value):'';
const generatedFilename=value=>opaque(value)||/(?:\s--\s|[_-])[a-f0-9]{10,128}(?:\.[a-z0-9]{1,12})?$/iu.test(text(value));
const observed=(metadata,name)=>metadata.documentMetadata?.[name]?.status==='observed_unreviewed'?text(metadata.documentMetadata[name].value):'';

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
  const type=text(record.original?.content_type||record.content_type||record.mediaType||record.mime_type).split(';')[0].toLowerCase();
  if(type==='application/pdf')return 'PDF';
  if(['text/html','application/xhtml+xml'].includes(type))return 'HTML';
  if(type==='application/json')return 'JSON';
  if(type.startsWith('image/'))return 'Image';
  if(type.startsWith('text/'))return 'Text';
  const ext=/\.([a-z0-9]+)$/iu.exec(filename||text(record.filename)||text(record.name))?.[1];
  return ext?ext.toUpperCase():readable(record.type)||'Document';
}

export function documentFileDisplay(record={}){
  const metadata={...record.original_metadata,...record.provenance,...record.source_metadata};
  const originalFilename=[metadata.source_filename,metadata.original_filename,metadata.originalFilename,metadata.sourceFilename,record.original_filename,record.originalFilename,record.original?.original_filename,record.original?.filename,observed(metadata,'original_filename')].map(text).find(Boolean)||'';
  const urlFilename=sourceFilename(record,metadata);
  const registeredFilename=text(record.filename)||text(record.name);
  const registeredName=generatedFilename(registeredFilename)?'':readable(registeredFilename);
  const preferred=readable(metadata.preferred_filename)||(metadata.documentMetadata?.preferred_filename?.status==='display_name_only'?readable(metadata.documentMetadata.preferred_filename.value):'');
  const title=[record.title,metadata.title,observed(metadata,'cover_title'),observed(metadata,'portal_title')].map(readable).find(Boolean)
    ||readable(originalFilename)||urlFilename||registeredName||preferred||readable(metadata.intakeLabel);
  const formatLabel=format(record,originalFilename||urlFilename||registeredFilename);
  const displayTitle=title||(formatLabel==='Document'?'Document record':formatLabel+' document');
  const filename=readable(originalFilename)||urlFilename||registeredName||'';
  const filenameBasis=readable(originalFilename)?'original_filename':urlFilename?'source_url_filename':filename?'registered_filename':'unknown';
  return {title:displayTitle,filename,filenameBasis,formatLabel,originalFilename:originalFilename||null,
    sourceUrlFilename:urlFilename||null,storedFilename:registeredFilename||null,
    filenameNote:originalFilename?'':urlFilename?'Filename from captured source URL; original filename not recorded':'Original filename not recorded'};
}

export const documentDisplayName=record=>documentFileDisplay(record).title;
