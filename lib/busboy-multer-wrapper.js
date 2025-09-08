/*
 * The MIT License (MIT)
 *
 * Copyright (c) 2014 Apigee Corporation
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */

'use strict';

var Busboy = require('busboy');
var _ = require('lodash');

/**
 * Busboy wrapper that mimics multer's API for multipart form data handling
 */

/**
 * Mock memory storage to match multer's memoryStorage API
 */
function memoryStorage() {
  return {
    _handleFile: function (req, file, cb) {
      var chunks = [];
      var size = 0;
      
      file.stream.on('data', function (chunk) {
        chunks.push(chunk);
        size += chunk.length;
      });
      
      file.stream.on('end', function () {
        cb(null, {
          buffer: Buffer.concat(chunks),
          size: size
        });
      });
      
      file.stream.on('error', cb);
    },
    _removeFile: function (req, file, cb) {
      // Memory storage doesn't need to remove files
      cb();
    }
  };
}

/**
 * Create a busboy middleware that mimics multer's behavior
 */
function createBusboyMiddleware(options) {
  options = options || {};
  var storage = options.storage || memoryStorage();
  var limits = options.limits || {};
  
  return function busboyMiddleware(req, res, next) {
    // Skip if not multipart
    if (!req.headers['content-type'] || !req.headers['content-type'].startsWith('multipart/form-data')) {
      return next();
    }
    
    // Skip if already processed
    if (req.files !== undefined || req.body !== undefined) {
      return next();
    }
    
    var busboy = new Busboy({
      headers: req.headers,
      limits: limits
    });
    
    req.files = [];
    req.body = {};
    
    var filePromises = [];
    var error = null;
    
    busboy.on('file', function (fieldname, file, filename, encoding, mimetype) {
      var fileInfo = {
        fieldname: fieldname,
        originalname: filename,
        encoding: encoding,
        mimetype: mimetype,
        stream: file
      };
      
      if (storage._handleFile) {
        var promise = new Promise(function (resolve, reject) {
          storage._handleFile(req, fileInfo, function (err, info) {
            if (err) {
              reject(err);
            } else {
              var processedFile = {
                fieldname: fieldname,
                originalname: filename,
                encoding: encoding,
                mimetype: mimetype,
                buffer: info.buffer,
                size: info.size
              };
              req.files.push(processedFile);
              resolve();
            }
          });
        });
        filePromises.push(promise);
      }
    });
    
    busboy.on('field', function (fieldname, val, fieldnameTruncated, valTruncated, encoding, mimetype) {
      if (req.body[fieldname]) {
        if (Array.isArray(req.body[fieldname])) {
          req.body[fieldname].push(val);
        } else {
          req.body[fieldname] = [req.body[fieldname], val];
        }
      } else {
        req.body[fieldname] = val;
      }
    });
    
    busboy.on('error', function (err) {
      error = err;
    });
    
    busboy.on('finish', function () {
      Promise.all(filePromises)
        .then(function () {
          if (error) {
            return next(error);
          }
          next();
        })
        .catch(next);
    });
    
    req.pipe(busboy);
  };
}

/**
 * Create a fields middleware that handles specific field configurations
 */
function createFieldsMiddleware(fieldsConfig, options) {
  options = options || {};
  var storage = options.storage || memoryStorage();
  var limits = options.limits || {};
  
  return function fieldsMiddleware(req, res, next) {
    // Skip if not multipart
    if (!req.headers['content-type'] || !req.headers['content-type'].startsWith('multipart/form-data')) {
      return next();
    }
    
    // Skip if already processed
    if (req.files !== undefined || req.body !== undefined) {
      return next();
    }
    
    var busboy = new Busboy({
      headers: req.headers,
      limits: limits
    });
    
    req.files = {};
    req.body = {};
    
    var filePromises = [];
    var error = null;
    var fieldMap = {};
    
    // Create a map for easier lookup
    fieldsConfig.forEach(function (field) {
      fieldMap[field.name] = field.maxCount || 1;
    });
    
    busboy.on('file', function (fieldname, file, filename, encoding, mimetype) {
      if (!fieldMap.hasOwnProperty(fieldname)) {
        // Field not configured, skip file
        file.resume();
        return;
      }
      
      if (!req.files[fieldname]) {
        req.files[fieldname] = [];
      }
      
      var maxCount = fieldMap[fieldname];
      if (req.files[fieldname].length >= maxCount) {
        // Already at max count, skip file
        file.resume();
        return;
      }
      
      var fileInfo = {
        fieldname: fieldname,
        originalname: filename,
        encoding: encoding,
        mimetype: mimetype,
        stream: file
      };
      
      if (storage._handleFile) {
        var promise = new Promise(function (resolve, reject) {
          storage._handleFile(req, fileInfo, function (err, info) {
            if (err) {
              reject(err);
            } else {
              var processedFile = {
                fieldname: fieldname,
                originalname: filename,
                encoding: encoding,
                mimetype: mimetype,
                buffer: info.buffer,
                size: info.size
              };
              req.files[fieldname].push(processedFile);
              resolve();
            }
          });
        });
        filePromises.push(promise);
      }
    });
    
    busboy.on('field', function (fieldname, val, fieldnameTruncated, valTruncated, encoding, mimetype) {
      if (req.body[fieldname]) {
        if (Array.isArray(req.body[fieldname])) {
          req.body[fieldname].push(val);
        } else {
          req.body[fieldname] = [req.body[fieldname], val];
        }
      } else {
        req.body[fieldname] = val;
      }
    });
    
    busboy.on('error', function (err) {
      error = err;
    });
    
    busboy.on('finish', function () {
      Promise.all(filePromises)
        .then(function () {
          if (error) {
            return next(error);
          }
          next();
        })
        .catch(next);
    });
    
    req.pipe(busboy);
  };
}

/**
 * Create an array middleware that handles any number of files with the same field name
 */
function createArrayMiddleware(fieldname, maxCount, options) {
  options = options || {};
  var storage = options.storage || memoryStorage();
  var limits = options.limits || {};
  
  return function arrayMiddleware(req, res, next) {
    // Skip if not multipart
    if (!req.headers['content-type'] || !req.headers['content-type'].startsWith('multipart/form-data')) {
      return next();
    }
    
    // Skip if already processed
    if (req.files !== undefined || req.body !== undefined) {
      return next();
    }
    
    var busboy = new Busboy({
      headers: req.headers,
      limits: limits
    });
    
    req.files = [];
    req.body = {};
    
    var filePromises = [];
    var error = null;
    var fileCount = 0;
    
    busboy.on('file', function (fname, file, filename, encoding, mimetype) {
      if (fieldname && fname !== fieldname) {
        // Not the field we're looking for, skip
        file.resume();
        return;
      }
      
      if (maxCount && fileCount >= maxCount) {
        // Already at max count, skip file
        file.resume();
        return;
      }
      
      fileCount++;
      
      var fileInfo = {
        fieldname: fname,
        originalname: filename,
        encoding: encoding,
        mimetype: mimetype,
        stream: file
      };
      
      if (storage._handleFile) {
        var promise = new Promise(function (resolve, reject) {
          storage._handleFile(req, fileInfo, function (err, info) {
            if (err) {
              reject(err);
            } else {
              var processedFile = {
                fieldname: fname,
                originalname: filename,
                encoding: encoding,
                mimetype: mimetype,
                buffer: info.buffer,
                size: info.size
              };
              req.files.push(processedFile);
              resolve();
            }
          });
        });
        filePromises.push(promise);
      }
    });
    
    busboy.on('field', function (fname, val, fieldnameTruncated, valTruncated, encoding, mimetype) {
      if (req.body[fname]) {
        if (Array.isArray(req.body[fname])) {
          req.body[fname].push(val);
        } else {
          req.body[fname] = [req.body[fname], val];
        }
      } else {
        req.body[fname] = val;
      }
    });
    
    busboy.on('error', function (err) {
      error = err;
    });
    
    busboy.on('finish', function () {
      Promise.all(filePromises)
        .then(function () {
          if (error) {
            return next(error);
          }
          next();
        })
        .catch(next);
    });
    
    req.pipe(busboy);
  };
}

/**
 * Main multer-like constructor function
 */
function multerWrapper(options) {
  options = options || {};
  
  var middleware = createBusboyMiddleware(options);
  
  // Add methods to match multer's API
  middleware.fields = function (fieldsConfig) {
    return createFieldsMiddleware(fieldsConfig, options);
  };
  
  middleware.array = function (fieldname, maxCount) {
    return createArrayMiddleware(fieldname, maxCount, options);
  };
  
  middleware.single = function (fieldname) {
    return createArrayMiddleware(fieldname, 1, options);
  };
  
  middleware.any = function () {
    return createArrayMiddleware(null, null, options);
  };
  
  middleware.none = function () {
    return function (req, res, next) {
      if (!req.headers['content-type'] || !req.headers['content-type'].startsWith('multipart/form-data')) {
        return next();
      }
      
      if (req.body !== undefined) {
        return next();
      }
      
      var busboy = new Busboy({
        headers: req.headers,
        limits: options.limits || {}
      });
      
      req.body = {};
      
      busboy.on('file', function (fieldname, file, filename, encoding, mimetype) {
        // Discard files for .none()
        file.resume();
      });
      
      busboy.on('field', function (fieldname, val, fieldnameTruncated, valTruncated, encoding, mimetype) {
        if (req.body[fieldname]) {
          if (Array.isArray(req.body[fieldname])) {
            req.body[fieldname].push(val);
          } else {
            req.body[fieldname] = [req.body[fieldname], val];
          }
        } else {
          req.body[fieldname] = val;
        }
      });
      
      busboy.on('finish', function () {
        next();
      });
      
      busboy.on('error', next);
      
      req.pipe(busboy);
    };
  };
  
  return middleware;
}

// Static methods to match multer's API
multerWrapper.memoryStorage = memoryStorage;

// DiskStorage placeholder (not implemented for this wrapper)
multerWrapper.diskStorage = function (options) {
  throw new Error('Disk storage not implemented in busboy wrapper. Use memory storage instead.');
};

module.exports = multerWrapper;
