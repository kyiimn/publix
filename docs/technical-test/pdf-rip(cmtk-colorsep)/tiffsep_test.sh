vips bandjoin "Newspaper_Plate_Cyan.tif Newspaper_Plate_Magenta.tif Newspaper_Plate_Yellow.tif Newspaper_Plate_Black.tif" Newspaper_Plate.tif
vips copy Newspaper_Plate.tif NN.tif --interpretation cmyk
vips invert NN.tif NNN.tif
vips resize NNN.tif NNNN.tif 0.5