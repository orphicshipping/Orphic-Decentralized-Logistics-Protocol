/** Public GSC transfer contract only; no private ESM code or release authority. */
export interface WaterSample {time:string;valueM:number|null;sigmaM:number|null;quality:'preliminary'|'verified';flags:string;firstFlagRole:'outlier_count'|'inferred';}
export interface ReviewProjection {
  schema:'gsc.industrial-review.v1'; audience:'INTERNAL';status:'UNADMITTED_SOURCE_REVIEW';
  canonicalAdmission:false;release:null;compiledAt:string;captureManifestDigest:string;esmReviewDigest:string;
  operation:string;executionId:string;verification:'LOCAL_HASH_BINDINGS_ONLY';
  sources:{file:string;sourceId:string;digest:string;retrievedAt:string;acquisitionDigest:string}[];
  station:{id:string;name:string;latitude:number;longitude:number;horizontalDatum:'not-declared-by-response';markerAltitudeM:null};
  water:{unit:'m';verticalDatum:'NAVD88';sourcePublishedAt:null;retrievedAt:string;samples:WaterSample[];
    expectedCadenceMs:360000;staleAfterMs:1080000;sigmaMeaning:'standard-deviation-of-1-second-samples';latestObservedAt:string|null;};
  terrain:{width:number;height:number;affine:number[];bounds:number[];horizontalCrs:'EPSG:4269';verticalDatum:'NAVD88';unit:'m';
    heights:(number|null)[];pixelInterpretation:'area-center';resampling:'provider-nearest';surveyedAt:null;retrievedAt:string;
    rawArtifactDigest:string;gridDigest:string;minimumM:number;maximumM:number;missingCells:number;};
  nonclaims:{sourceAuthenticated:false;independentVerification:false;datumTransformation:false;floodModel:false;navigation:false;releaseAuthorization:false;};
}
