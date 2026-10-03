/** Generated wire-contract fixture, never labelled a real NOAA capture in tests. */
export function fixture(){
 const hash='sha256:'+'a'.repeat(64),at='2026-09-29T06:00:00.000Z';
 const files=['station.json','water-level.json','terrain-service.json','terrain.tif','terrain-grid.json'];
 return {schema:'gsc.industrial-review.v1',audience:'INTERNAL',status:'UNADMITTED_SOURCE_REVIEW',canonicalAdmission:false,release:null,compiledAt:at,captureManifestDigest:hash,esmReviewDigest:hash,operation:'gsc.industrial-source-review.compile.v1',executionId:'execution:test',verification:'LOCAL_HASH_BINDINGS_ONLY',
 sources:files.map((file,i)=>({file,sourceId:i<2?'noaa-coops':i<4?'usgs-3dep':'gsc-usgs-grid',digest:hash,retrievedAt:at,acquisitionDigest:hash})),
 station:{id:'9414290',name:'San Francisco',latitude:37.806305,longitude:-122.46589,horizontalDatum:'not-declared-by-response',markerAltitudeM:null},
 water:{unit:'m',verticalDatum:'NAVD88',sourcePublishedAt:null,retrievedAt:at,samples:[{time:'2026-09-29T05:48:00.000Z',valueM:0,sigmaM:0.05,quality:'preliminary',flags:'2,0,0,0',firstFlagRole:'outlier_count'},{time:'2026-09-29T05:54:00.000Z',valueM:.662,sigmaM:.054,quality:'verified',flags:'0,0,0,0',firstFlagRole:'inferred'}],expectedCadenceMs:360000,staleAfterMs:1080000,sigmaMeaning:'standard-deviation-of-1-second-samples',latestObservedAt:'2026-09-29T05:54:00.000Z'},
 terrain:{width:129,height:129,affine:[.2/129,0,-122.55,0,-.2/129,37.92],bounds:[-122.55,37.72,-122.35,37.92],horizontalCrs:'EPSG:4269',verticalDatum:'NAVD88',unit:'m',heights:Array(16641).fill(10),pixelInterpretation:'area-center',resampling:'provider-nearest',surveyedAt:null,retrievedAt:at,rawArtifactDigest:hash,gridDigest:hash,minimumM:10,maximumM:10,missingCells:0},
 nonclaims:{sourceAuthenticated:false,independentVerification:false,datumTransformation:false,floodModel:false,navigation:false,releaseAuthorization:false}};
}
